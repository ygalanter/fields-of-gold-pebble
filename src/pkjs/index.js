'use strict';

var Clay = require('@rebble/clay');
var clayConfig = require('./config');
var customClay = require('./custom-clay');
var base64 = require('./base64');
var messageKeys = require('message_keys');

var PHOTO_FIELD = '__PHOTO_PBI';
var STORAGE_PREFIX = 'fields-of-gold.photo.v1.';
var CHUNK_SIZE = 900;
var MAX_SEND_ATTEMPTS = 3;
var MAX_CONFIG_TRANSACTION_ATTEMPTS = 3;

var clay = new Clay(clayConfig, customClay, {autoHandleEvents: false});
var volatileImages = {};
var sendQueue = [];
var sending = false;
var transfer = null;
var pendingTransfer = null;
var photoTransferGeneration = 0;

function dimensionsForPlatform(platform) {
  switch (platform) {
    case 'chalk':
      return {width: 180, height: 180};
    case 'emery':
      return {width: 200, height: 228};
    case 'gabbro':
      return {width: 260, height: 260};
    case 'basalt':
    default:
      return {width: 144, height: 168};
  }
}

function activeDimensions() {
  var info = null;
  try {
    info = Pebble.getActiveWatchInfo && Pebble.getActiveWatchInfo();
  } catch (error) {
    console.log('Unable to read active watch info: ' + error.message);
  }
  return dimensionsForPlatform(info && info.platform ? info.platform : 'basalt');
}

function storageKey(width, height) {
  return STORAGE_PREFIX + width + 'x' + height;
}

function clearTransientClayPhoto() {
  try {
    var stored = JSON.parse(localStorage.getItem('clay-settings') || '{}');
    if (Object.prototype.hasOwnProperty.call(stored, PHOTO_FIELD)) {
      delete stored[PHOTO_FIELD];
      localStorage.setItem('clay-settings', JSON.stringify(stored));
    }
  } catch (error) {
    console.log('Unable to clean transient Clay photo value: ' + error.message);
  }
}

function checksum16(bytes) {
  var checksum = 0;
  for (var i = 0; i < bytes.length; i += 1) {
    checksum = (checksum + bytes[i]) & 0xFFFF;
  }
  return checksum;
}

function validatePbi(bytes, width, height) {
  if (!bytes || bytes.length < 28) {
    throw new Error('PBI is too short');
  }
  var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  var rowBytes = Math.floor((width + 1) / 2);
  var expectedLength = 12 + rowBytes * height + 16;
  if (bytes.length !== expectedLength ||
      view.getUint16(0, true) !== rowBytes ||
      view.getUint16(2, true) !== 0x1008 ||
      view.getInt16(4, true) !== 0 ||
      view.getInt16(6, true) !== 0 ||
      view.getInt16(8, true) !== width ||
      view.getInt16(10, true) !== height) {
    throw new Error('PBI header or dimensions are invalid');
  }

  var paletteOffset = 12 + rowBytes * height;
  for (var i = 0; i < 16; i += 1) {
    if ((bytes[paletteOffset + i] & 0xC0) !== 0xC0) {
      throw new Error('PBI palette contains a non-opaque color');
    }
  }
  return expectedLength;
}

function saveImage(encoded, width, height) {
  var bytes = base64.decode(encoded);
  validatePbi(bytes, width, height);
  var record = {
    version: 1,
    width: width,
    height: height,
    length: bytes.length,
    checksum: checksum16(bytes),
    data: encoded,
    dirty: true,
    bytes: bytes
  };
  var key = storageKey(width, height);
  volatileImages[key] = record;
  localStorage.setItem(key, JSON.stringify({
    version: record.version,
    width: record.width,
    height: record.height,
    length: record.length,
    checksum: record.checksum,
    data: record.data,
    dirty: record.dirty
  }));
  return record;
}

function loadImage(width, height) {
  var key = storageKey(width, height);
  var record = volatileImages[key];
  if (record && record.bytes && record.version === 1 &&
      record.width === width && record.height === height && record.data &&
      record.bytes.length === record.length) {
    // saveImage() and the first storage read already validated these bytes.
    // Reuse them during retries and acknowledgements instead of repeatedly
    // decoding and checksumming the same 12-34KB base64 payload.
    record.dirty = record.dirty === true;
    return record;
  }
  if (!record) {
    var stored;
    try {
      stored = localStorage.getItem(key);
    } catch (error) {
      console.log('Unable to read cached custom photo: ' + error.message);
      return null;
    }
    if (!stored) {
      return null;
    }
    try {
      record = JSON.parse(stored);
    } catch (error) {
      console.log('Ignoring invalid stored photo metadata: ' + error.message);
      return null;
    }
  }

  try {
    if (!record || record.version !== 1 ||
        record.width !== width || record.height !== height || !record.data) {
      throw new Error('Stored photo metadata does not match this watch');
    }
    var bytes = base64.decode(record.data);
    validatePbi(bytes, width, height);
    var checksum = checksum16(bytes);
    if (bytes.length !== record.length || checksum !== record.checksum) {
      throw new Error('Stored photo checksum does not match');
    }
    record.dirty = record.dirty === true;
    record.bytes = bytes;
    volatileImages[key] = record;
    return record;
  } catch (error) {
    console.log('Ignoring invalid stored photo: ' + error.message);
    return null;
  }
}

function markImageClean(width, height, checksum) {
  var record = loadImage(width, height);
  if (!record || record.checksum !== checksum) {
    return;
  }
  record.dirty = false;
  volatileImages[storageKey(width, height)] = record;
  try {
    localStorage.setItem(storageKey(width, height), JSON.stringify({
      version: record.version,
      width: record.width,
      height: record.height,
      length: record.length,
      checksum: record.checksum,
      data: record.data,
      dirty: false
    }));
  } catch (error) {
    console.log('Could not mark custom photo delivered: ' + error.message);
  }
}

function storedClaySetting(key, fallback) {
  try {
    var settings = JSON.parse(localStorage.getItem('clay-settings') || '{}');
    var value = settings[key];
    if (value && typeof value === 'object' &&
        Object.prototype.hasOwnProperty.call(value, 'value')) {
      value = value.value;
    }
    return typeof value === 'undefined' ? fallback : value;
  } catch (error) {
    return fallback;
  }
}

function queueMessage(dictionary, onSuccess, onFailure) {
  sendQueue.push({
    dictionary: dictionary,
    attempts: 0,
    onSuccess: onSuccess,
    onFailure: onFailure
  });
  pumpQueue();
}

function pumpQueue() {
  if (sending || sendQueue.length === 0) {
    return;
  }
  sending = true;
  var job = sendQueue[0];

  function attempt() {
    job.attempts += 1;
    Pebble.sendAppMessage(job.dictionary, function() {
      sendQueue.shift();
      sending = false;
      if (job.onSuccess) {
        job.onSuccess();
      }
      pumpQueue();
    }, function(error) {
      if (job.attempts < MAX_SEND_ATTEMPTS) {
        setTimeout(attempt, 250 * job.attempts);
        return;
      }
      sendQueue.shift();
      sending = false;
      if (job.onFailure) {
        job.onFailure(error);
      }
      pumpQueue();
    });
  }

  attempt();
}

function failTransfer(error) {
  if (!transfer || !transfer.cancelled) {
    console.log('Photo transfer failed: ' + JSON.stringify(error || {}));
  }
  transfer = null;
  startPendingTransfer();
}

function cancelPhotoTransfers() {
  photoTransferGeneration += 1;
  pendingTransfer = null;
  if (transfer) {
    transfer.cancelled = true;
  }
}

function startPendingTransfer() {
  if (!pendingTransfer || transfer) {
    return;
  }
  var pending = pendingTransfer;
  pendingTransfer = null;
  startTransfer(pending.width, pending.height, true);
}

function finishTransfer() {
  if (!transfer) {
    return;
  }
  if (transfer.cancelled) {
    transfer = null;
    startPendingTransfer();
    return;
  }
  var dictionary = {};
  dictionary[messageKeys.IMAGE_END] = 1;
  dictionary[messageKeys.IMAGE_LENGTH] = transfer.bytes.length;
  dictionary[messageKeys.IMAGE_CHECKSUM] = transfer.checksum;
  queueMessage(dictionary, function() {
    if (!transfer) {
      return;
    }
    if (transfer.cancelled) {
      transfer = null;
      startPendingTransfer();
      return;
    }
    var completed = transfer;
    console.log('Custom photo transfer complete (' + completed.bytes.length + ' bytes)');
    markImageClean(completed.width, completed.height, completed.checksum);
    transfer = null;
    startPendingTransfer();
  }, failTransfer);
}

function sendNextChunk() {
  if (!transfer) {
    return;
  }
  if (transfer.cancelled) {
    transfer = null;
    startPendingTransfer();
    return;
  }
  if (transfer.offset >= transfer.bytes.length) {
    finishTransfer();
    return;
  }

  var end = Math.min(transfer.offset + CHUNK_SIZE, transfer.bytes.length);
  var chunk = [];
  for (var i = transfer.offset; i < end; i += 1) {
    chunk.push(transfer.bytes[i]);
  }

  var dictionary = {};
  dictionary[messageKeys.IMAGE_OFFSET] = transfer.offset;
  dictionary[messageKeys.IMAGE_CHUNK] = chunk;
  queueMessage(dictionary, function() {
    if (!transfer) {
      return;
    }
    if (transfer.cancelled) {
      transfer = null;
      startPendingTransfer();
      return;
    }
    transfer.offset = end;
    sendNextChunk();
  }, failTransfer);
}

function startTransfer(width, height, queueIfBusy) {
  if (transfer) {
    if (queueIfBusy) {
      // A newly selected photo supersedes anything already waiting. Let the
      // current sequential transfer finish, then send the newest phone copy.
      pendingTransfer = {width: width, height: height};
      console.log('Queued newer custom photo behind the active transfer');
    }
    return;
  }
  var record = loadImage(width, height);
  if (!record) {
    console.log('No custom photo stored for ' + width + 'x' + height);
    return;
  }

  transfer = {
    width: width,
    height: height,
    bytes: record.bytes,
    checksum: record.checksum,
    offset: 0,
    cancelled: false
  };

  var dictionary = {};
  dictionary[messageKeys.IMAGE_BEGIN] = 1;
  dictionary[messageKeys.IMAGE_WIDTH] = width;
  dictionary[messageKeys.IMAGE_HEIGHT] = height;
  dictionary[messageKeys.IMAGE_LENGTH] = transfer.bytes.length;
  dictionary[messageKeys.IMAGE_CHECKSUM] = transfer.checksum;
  queueMessage(dictionary, sendNextChunk, failTransfer);
}

function sendConfiguration(background, shade, photoRecord, dimensions,
                           transactionAttempt) {
  if (background !== 6) {
    cancelPhotoTransfers();
  }
  var transferGeneration = photoTransferGeneration;

  var dictionary = {};
  dictionary[messageKeys.BACKGROUND] = background;
  dictionary[messageKeys.SHADE] = shade;
  if (background === 6 && photoRecord) {
    dictionary[messageKeys.IMAGE_DESIRED_CHECKSUM] = photoRecord.checksum;
  }

  queueMessage(dictionary, function() {
    console.log('Configuration sent to watch');
    var selected = parseInt(storedClaySetting('BACKGROUND', '4'), 10);
    if (background === 6 && photoRecord && selected === 6 &&
        transferGeneration === photoTransferGeneration) {
      startTransfer(dimensions.width, dimensions.height, true);
    }
  }, function(error) {
    console.log('Configuration send failed: ' + JSON.stringify(error || {}));
    if (!photoRecord || transactionAttempt + 1 >= MAX_CONFIG_TRANSACTION_ATTEMPTS) {
      return;
    }
    setTimeout(function() {
      var latest = loadImage(dimensions.width, dimensions.height);
      var selected = parseInt(storedClaySetting('BACKGROUND', '4'), 10);
      if (latest && latest.dirty && selected === 6) {
        var latestShade = parseInt(storedClaySetting('SHADE', 70), 10);
        latestShade = isNaN(latestShade) ? 70 : Math.max(0, Math.min(100, latestShade));
        sendConfiguration(6, latestShade, latest, dimensions,
                          transactionAttempt + 1);
      }
    }, 750 * (transactionAttempt + 1));
  });
}

function syncDirtyPhoto() {
  var dimensions = activeDimensions();
  var record = loadImage(dimensions.width, dimensions.height);
  var background = parseInt(storedClaySetting('BACKGROUND', '4'), 10);
  if (!record || !record.dirty || background !== 6) {
    return;
  }
  var shade = parseInt(storedClaySetting('SHADE', 70), 10);
  shade = isNaN(shade) ? 70 : Math.max(0, Math.min(100, shade));
  sendConfiguration(6, shade, record, dimensions, 0);
}

function parseClayResponse(response) {
  var text = response;
  if (text.charAt(0) !== '{') {
    text = decodeURIComponent(text);
  }
  return JSON.parse(text);
}

function clayValue(settings, key) {
  var entry = settings[key];
  if (entry && typeof entry === 'object' &&
      Object.prototype.hasOwnProperty.call(entry, 'value')) {
    return entry.value;
  }
  return entry;
}

function payloadValue(payload, key, name) {
  if (payload && typeof payload[key] !== 'undefined') {
    return payload[key];
  }
  if (payload && typeof payload[name] !== 'undefined') {
    return payload[name];
  }
  return undefined;
}

Pebble.addEventListener('ready', function() {
  console.log('Fields of Gold phone companion ready');
  setTimeout(syncDirtyPhoto, 500);
});

Pebble.addEventListener('showConfiguration', function() {
  clearTransientClayPhoto();
  try {
    clay.meta.activeWatchInfo =
      Pebble.getActiveWatchInfo && Pebble.getActiveWatchInfo();
  } catch (error) {
    clay.meta.activeWatchInfo = null;
    console.log('Unable to refresh Clay watch info: ' + error.message);
  }
  Pebble.openURL(clay.generateUrl());
});

Pebble.addEventListener('webviewclosed', function(event) {
  if (!event || !event.response) {
    return;
  }

  try {
    var settings = parseClayResponse(event.response);
    var encodedPhoto = clayValue(settings, PHOTO_FIELD);
    delete settings[PHOTO_FIELD];

    var background = parseInt(clayValue(settings, 'BACKGROUND'), 10);
    var shade = parseInt(clayValue(settings, 'SHADE'), 10);
    background = isNaN(background) ? 4 : Math.max(0, Math.min(6, background));
    shade = isNaN(shade) ? 70 : Math.max(0, Math.min(100, shade));

    // Persist only the small ordinary values in Clay's own settings object.
    clay.setSettings({BACKGROUND: String(background), SHADE: shade});
    clearTransientClayPhoto();

    var dimensions = activeDimensions();
    var photoRecord = null;
    if (encodedPhoto) {
      try {
        photoRecord = saveImage(encodedPhoto, dimensions.width, dimensions.height);
      } catch (storageError) {
        // saveImage populates the volatile cache before localStorage. The new
        // photo can still be sent during this companion session if quota fails.
        console.log('Could not persist custom photo: ' + storageError.message);
        photoRecord = loadImage(dimensions.width, dimensions.height);
      }
    }
    if (background === 6 && !photoRecord) {
      var cached = loadImage(dimensions.width, dimensions.height);
      if (cached && cached.dirty) {
        photoRecord = cached;
      }
    }

    sendConfiguration(background, shade, photoRecord, dimensions, 0);
  } catch (error) {
    console.log('Invalid configuration response: ' + error.message);
  }
});

Pebble.addEventListener('appmessage', function(event) {
  var payload = event && event.payload ? event.payload : {};
  var request = payloadValue(payload, messageKeys.IMAGE_REQUEST, 'IMAGE_REQUEST');
  if (!request) {
    return;
  }
  if (parseInt(storedClaySetting('BACKGROUND', '4'), 10) !== 6) {
    return;
  }

  var dimensions = activeDimensions();
  var requestedWidth = parseInt(
    payloadValue(payload, messageKeys.IMAGE_WIDTH, 'IMAGE_WIDTH'), 10);
  var requestedHeight = parseInt(
    payloadValue(payload, messageKeys.IMAGE_HEIGHT, 'IMAGE_HEIGHT'), 10);
  if (!isNaN(requestedWidth) && !isNaN(requestedHeight)) {
    dimensions = {width: requestedWidth, height: requestedHeight};
  }
  // If the watch timed out an earlier stream while the phone was still
  // draining it, remember this request and resend once that stream ends.
  startTransfer(dimensions.width, dimensions.height, true);
});
