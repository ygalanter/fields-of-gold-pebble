'use strict';

// Clay injects this function into its generated WebView by calling toString().
// Keep every helper it needs inside the function body; require() and closures
// are not available once it is running in the configuration page.
module.exports = function() {
  var clayConfig = this;

  function targetForPlatform(platform) {
    switch (platform) {
      case 'chalk':
        return {width: 180, height: 180, round: true};
      case 'emery':
        return {width: 200, height: 228, round: false};
      case 'gabbro':
        return {width: 260, height: 260, round: true};
      case 'basalt':
      default:
        return {width: 144, height: 168, round: false};
    }
  }

  function clamp(value, low, high) {
    return Math.max(low, Math.min(high, value));
  }

  function colorId(red, green, blue) {
    return (red << 4) | (green << 2) | blue;
  }

  function colorFromId(id) {
    return {
      red: (id >> 4) & 3,
      green: (id >> 2) & 3,
      blue: id & 3
    };
  }

  function makeHistogram(pixelData) {
    var histogram = [];
    var i;
    for (i = 0; i < 64; i += 1) {
      histogram[i] = 0;
    }

    for (i = 0; i < pixelData.length; i += 4) {
      var red = clamp(Math.round(pixelData[i] / 85), 0, 3);
      var green = clamp(Math.round(pixelData[i + 1] / 85), 0, 3);
      var blue = clamp(Math.round(pixelData[i + 2] / 85), 0, 3);
      histogram[colorId(red, green, blue)] += 1;
    }

    var entries = [];
    for (i = 0; i < histogram.length; i += 1) {
      if (histogram[i] === 0) {
        continue;
      }
      var color = colorFromId(i);
      entries.push({
        id: i,
        red: color.red,
        green: color.green,
        blue: color.blue,
        count: histogram[i]
      });
    }
    return entries;
  }

  function boxStats(box) {
    var minRed = 3;
    var minGreen = 3;
    var minBlue = 3;
    var maxRed = 0;
    var maxGreen = 0;
    var maxBlue = 0;
    var total = 0;

    for (var i = 0; i < box.length; i += 1) {
      var entry = box[i];
      minRed = Math.min(minRed, entry.red);
      minGreen = Math.min(minGreen, entry.green);
      minBlue = Math.min(minBlue, entry.blue);
      maxRed = Math.max(maxRed, entry.red);
      maxGreen = Math.max(maxGreen, entry.green);
      maxBlue = Math.max(maxBlue, entry.blue);
      total += entry.count;
    }

    return {
      ranges: [maxRed - minRed, maxGreen - minGreen, maxBlue - minBlue],
      total: total
    };
  }

  function splitBox(box) {
    var stats = boxStats(box);
    var channel = 0;
    if (stats.ranges[1] > stats.ranges[channel]) {
      channel = 1;
    }
    if (stats.ranges[2] > stats.ranges[channel]) {
      channel = 2;
    }
    var names = ['red', 'green', 'blue'];
    var name = names[channel];
    var sorted = box.slice().sort(function(left, right) {
      if (left[name] !== right[name]) {
        return left[name] - right[name];
      }
      return right.count - left.count;
    });

    var half = stats.total / 2;
    var accumulated = 0;
    var splitAt = 1;
    for (var i = 0; i < sorted.length - 1; i += 1) {
      accumulated += sorted[i].count;
      splitAt = i + 1;
      if (accumulated >= half) {
        break;
      }
    }
    splitAt = clamp(splitAt, 1, sorted.length - 1);
    return [sorted.slice(0, splitAt), sorted.slice(splitAt)];
  }

  function representative(box) {
    var total = 0;
    var red = 0;
    var green = 0;
    var blue = 0;
    var i;
    for (i = 0; i < box.length; i += 1) {
      total += box[i].count;
      red += box[i].red * box[i].count;
      green += box[i].green * box[i].count;
      blue += box[i].blue * box[i].count;
    }
    red /= total;
    green /= total;
    blue /= total;

    var best = box[0];
    var bestDistance = Number.MAX_VALUE;
    for (i = 0; i < box.length; i += 1) {
      var deltaRed = box[i].red - red;
      var deltaGreen = box[i].green - green;
      var deltaBlue = box[i].blue - blue;
      var distance = deltaRed * deltaRed + deltaGreen * deltaGreen + deltaBlue * deltaBlue;
      if (distance < bestDistance ||
          (distance === bestDistance && box[i].count > best.count)) {
        best = box[i];
        bestDistance = distance;
      }
    }
    return best.id;
  }

  function buildPalette(pixelData) {
    var entries = makeHistogram(pixelData);
    if (entries.length <= 16) {
      entries.sort(function(left, right) {
        return right.count - left.count;
      });
      return entries.map(function(entry) {
        return entry.id;
      });
    }

    var boxes = [entries];
    while (boxes.length < 16) {
      var bestIndex = -1;
      var bestScore = -1;
      for (var i = 0; i < boxes.length; i += 1) {
        if (boxes[i].length < 2) {
          continue;
        }
        var stats = boxStats(boxes[i]);
        var range = Math.max(stats.ranges[0], stats.ranges[1], stats.ranges[2]);
        var score = range * stats.total;
        if (score > bestScore) {
          bestScore = score;
          bestIndex = i;
        }
      }
      if (bestIndex < 0) {
        break;
      }
      var halves = splitBox(boxes[bestIndex]);
      boxes.splice(bestIndex, 1, halves[0], halves[1]);
    }

    return boxes.map(representative);
  }

  function nearestPaletteIndex(red, green, blue, palette) {
    var bestIndex = 0;
    var bestDistance = Number.MAX_VALUE;
    for (var i = 0; i < palette.length; i += 1) {
      var deltaRed = red - palette[i].red;
      var deltaGreen = green - palette[i].green;
      var deltaBlue = blue - palette[i].blue;
      var distance = deltaRed * deltaRed + deltaGreen * deltaGreen + deltaBlue * deltaBlue;
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = i;
      }
    }
    return bestIndex;
  }

  function quantizeAndPack(imageData, width, height) {
    var paletteIds = buildPalette(imageData.data);
    var palette = paletteIds.map(function(id) {
      var color = colorFromId(id);
      return {
        id: id,
        red: color.red * 85,
        green: color.green * 85,
        blue: color.blue * 85
      };
    });

    var rowBytes = Math.floor((width + 1) / 2);
    var pixelBytes = rowBytes * height;
    var bytes = new Uint8Array(12 + pixelBytes + 16);
    var view = new DataView(bytes.buffer);
    view.setUint16(0, rowBytes, true);
    view.setUint16(2, 0x1008, true); // PBI v1, GBitmapFormat4BitPalette
    view.setInt16(4, 0, true);
    view.setInt16(6, 0, true);
    view.setInt16(8, width, true);
    view.setInt16(10, height, true);

    var currentRed = new Float32Array(width + 2);
    var currentGreen = new Float32Array(width + 2);
    var currentBlue = new Float32Array(width + 2);
    var nextRed = new Float32Array(width + 2);
    var nextGreen = new Float32Array(width + 2);
    var nextBlue = new Float32Array(width + 2);
    var data = imageData.data;

    for (var y = 0; y < height; y += 1) {
      for (var x = 0; x < width; x += 1) {
        var pixelOffset = (y * width + x) * 4;
        var red = clamp(data[pixelOffset] + currentRed[x + 1], 0, 255);
        var green = clamp(data[pixelOffset + 1] + currentGreen[x + 1], 0, 255);
        var blue = clamp(data[pixelOffset + 2] + currentBlue[x + 1], 0, 255);
        var paletteIndex = nearestPaletteIndex(red, green, blue, palette);
        var chosen = palette[paletteIndex];

        data[pixelOffset] = chosen.red;
        data[pixelOffset + 1] = chosen.green;
        data[pixelOffset + 2] = chosen.blue;
        data[pixelOffset + 3] = 255;

        var packedOffset = 12 + y * rowBytes + Math.floor(x / 2);
        if ((x & 1) === 0) {
          bytes[packedOffset] = paletteIndex << 4;
        } else {
          bytes[packedOffset] |= paletteIndex;
        }

        var errorRed = red - chosen.red;
        var errorGreen = green - chosen.green;
        var errorBlue = blue - chosen.blue;

        currentRed[x + 2] += errorRed * 7 / 16;
        currentGreen[x + 2] += errorGreen * 7 / 16;
        currentBlue[x + 2] += errorBlue * 7 / 16;
        nextRed[x] += errorRed * 3 / 16;
        nextGreen[x] += errorGreen * 3 / 16;
        nextBlue[x] += errorBlue * 3 / 16;
        nextRed[x + 1] += errorRed * 5 / 16;
        nextGreen[x + 1] += errorGreen * 5 / 16;
        nextBlue[x + 1] += errorBlue * 5 / 16;
        nextRed[x + 2] += errorRed / 16;
        nextGreen[x + 2] += errorGreen / 16;
        nextBlue[x + 2] += errorBlue / 16;
      }

      var recycledRed = currentRed;
      var recycledGreen = currentGreen;
      var recycledBlue = currentBlue;
      currentRed = nextRed;
      currentGreen = nextGreen;
      currentBlue = nextBlue;
      nextRed = recycledRed;
      nextGreen = recycledGreen;
      nextBlue = recycledBlue;
      for (var clear = 0; clear < width + 2; clear += 1) {
        nextRed[clear] = 0;
        nextGreen[clear] = 0;
        nextBlue[clear] = 0;
      }
    }

    var paletteOffset = 12 + pixelBytes;
    var fallback = paletteIds.length ? paletteIds[0] : 0;
    for (var p = 0; p < 16; p += 1) {
      var id = p < paletteIds.length ? paletteIds[p] : fallback;
      bytes[paletteOffset + p] = 0xC0 | id;
    }

    return {
      bytes: bytes,
      colorCount: paletteIds.length
    };
  }

  function bytesToBase64(bytes) {
    var binary = '';
    var blockSize = 0x4000;
    for (var offset = 0; offset < bytes.length; offset += blockSize) {
      var block = bytes.subarray(offset, Math.min(offset + blockSize, bytes.length));
      binary += String.fromCharCode.apply(null, block);
    }
    return btoa(binary);
  }

  clayConfig.on(clayConfig.EVENTS.AFTER_BUILD, function() {
    var watchInfo = clayConfig.meta.activeWatchInfo;
    var platform = watchInfo && watchInfo.platform ? watchInfo.platform : 'basalt';
    var target = targetForPlatform(platform);
    var fileInput = document.getElementById('fog-photo-file');
    var urlInput = document.getElementById('fog-photo-url');
    var urlButton = document.getElementById('fog-photo-url-load');
    var urlProxyButton = document.getElementById('fog-photo-url-proxy');
    var urlProxyNote = document.getElementById('fog-photo-url-proxy-note');
    var canvas = document.getElementById('fog-photo-preview');
    var status = document.getElementById('fog-photo-status');
    var photoValue = clayConfig.getItemByMessageKey('__PHOTO_PBI');
    var background = clayConfig.getItemByMessageKey('BACKGROUND');
    var photoLoadGeneration = 0;
    var photoLoadTimer = null;

    if (photoValue) {
      photoValue.hide();
      photoValue.set('');
    }
    if (!fileInput || !urlInput || !urlButton || !urlProxyButton ||
        !urlProxyNote || !canvas || !status || !photoValue || !background) {
      return;
    }

    canvas.width = target.width;
    canvas.height = target.height;
    if (target.round) {
      canvas.style.borderRadius = '50%';
    }

    function setStatus(message, isError) {
      status.textContent = message;
      status.style.color = isError ? '#ff7777' : '#aaa';
    }

    function setSubmitDisabled(disabled) {
      var buttons = document.querySelectorAll('button[type="submit"], input[type="submit"]');
      for (var i = 0; i < buttons.length; i += 1) {
        buttons[i].disabled = disabled;
        buttons[i].style.opacity = disabled ? '0.5' : '1';
      }
    }

    function hideCompatibilityRetry() {
      urlProxyButton.style.display = 'none';
      urlProxyNote.style.display = 'none';
    }

    function resetPhotoLoad(message, isError) {
      if (photoLoadTimer) {
        clearTimeout(photoLoadTimer);
        photoLoadTimer = null;
      }
      photoLoadGeneration += 1;
      photoValue.set('');
      canvas.style.display = 'none';
      hideCompatibilityRetry();
      setSubmitDisabled(false);
      setStatus(message, isError);
    }

    function beginPhotoLoad(message, timeoutCallback) {
      if (photoLoadTimer) {
        clearTimeout(photoLoadTimer);
        photoLoadTimer = null;
      }
      photoLoadGeneration += 1;
      setSubmitDisabled(true);
      setStatus(message, false);
      photoValue.set('');
      canvas.style.display = 'none';
      hideCompatibilityRetry();
      var generation = photoLoadGeneration;
      photoLoadTimer = setTimeout(function() {
        if (timeoutCallback) {
          timeoutCallback(generation);
        } else {
          failPhotoLoad(
            generation,
            'Photo loading timed out. Check the URL or try a smaller image.');
        }
      }, 30000);
      return generation;
    }

    function failPhotoLoad(generation, message) {
      if (generation !== photoLoadGeneration) {
        return;
      }
      if (photoLoadTimer) {
        clearTimeout(photoLoadTimer);
        photoLoadTimer = null;
      }
      // Invalidate any FileReader or Image callback that arrives after failure.
      photoLoadGeneration += 1;
      photoValue.set('');
      setStatus(message, true);
      setSubmitDisabled(false);
    }

    function offerCompatibilityRetry(generation, message) {
      if (generation !== photoLoadGeneration) {
        return;
      }
      failPhotoLoad(
        generation,
        message ||
          'The browser could not load this image directly. The host may block access; retry through wsrv.nl below.');
      urlProxyButton.style.display = 'block';
      urlProxyNote.style.display = 'block';
    }

    function prepareImage(image, generation, sourceLabel, blockedRetry) {
      if (generation !== photoLoadGeneration) {
        return;
      }

      try {
        var sourceWidth = image.naturalWidth || image.width;
        var sourceHeight = image.naturalHeight || image.height;
        if (!sourceWidth || !sourceHeight) {
          throw new Error('Image has no dimensions');
        }

        var context = canvas.getContext('2d');
        context.fillStyle = '#000';
        context.fillRect(0, 0, target.width, target.height);
        context.imageSmoothingEnabled = true;
        if (typeof context.imageSmoothingQuality !== 'undefined') {
          context.imageSmoothingQuality = 'high';
        }

        var scale = Math.max(target.width / sourceWidth, target.height / sourceHeight);
        var cropWidth = target.width / scale;
        var cropHeight = target.height / scale;
        var sourceX = (sourceWidth - cropWidth) / 2;
        var sourceY = (sourceHeight - cropHeight) / 2;
        context.drawImage(
          image,
          sourceX,
          sourceY,
          cropWidth,
          cropHeight,
          0,
          0,
          target.width,
          target.height);

        var imageData = context.getImageData(0, 0, target.width, target.height);
        var result = quantizeAndPack(imageData, target.width, target.height);
        context.putImageData(imageData, 0, 0);
        canvas.style.display = 'block';
        photoValue.set(bytesToBase64(result.bytes));
        background.set('6');
        setStatus(
          'Ready from ' + sourceLabel + ': ' + target.width + '×' + target.height + ', ' +
          result.colorCount + ' colors, ' +
          (result.bytes.length / 1024).toFixed(1) + ' KB.',
          false);
        if (photoLoadTimer) {
          clearTimeout(photoLoadTimer);
          photoLoadTimer = null;
        }
        setSubmitDisabled(false);
      } catch (error) {
        var detail = error && error.message ? error.message : String(error);
        var blocked = error && error.name === 'SecurityError';
        blocked = blocked || /cross-origin|cross origin|taint|insecure/i.test(detail);
        if (blocked && blockedRetry) {
          blockedRetry();
        } else if (blocked) {
          failPhotoLoad(
            generation,
            'The image service returned data that the browser could not read.');
        } else {
          failPhotoLoad(generation, 'Photo processing failed: ' + detail);
        }
      }
    }

    fileInput.addEventListener('change', function() {
      var file = fileInput.files && fileInput.files[0];
      if (!file) {
        return;
      }
      if (file.type && file.type.indexOf('image/') !== 0) {
        resetPhotoLoad('Please choose an image file.', true);
        return;
      }

      var generation = beginPhotoLoad('Loading and preparing photo file…');

      var reader = new FileReader();
      reader.onerror = function() {
        failPhotoLoad(generation, 'The photo could not be read.');
      };
      reader.onload = function(event) {
        if (generation !== photoLoadGeneration) {
          return;
        }
        var image = new Image();
        image.onerror = function() {
          failPhotoLoad(generation, 'The selected image could not be decoded.');
        };
        image.onload = function() {
          prepareImage(image, generation, 'file');
        };
        image.src = event.target.result;
      };
      reader.readAsDataURL(file);
    });

    function compatibilityUrl(url) {
      return 'https://wsrv.nl/?url=' + encodeURIComponent(url) +
        '&w=' + target.width + '&h=' + target.height +
        '&fit=cover&a=center&output=png';
    }

    function hasEmbeddedCredentials(url) {
      var authority = url.replace(/^https:\/\//i, '').split(/[\/?#]/)[0];
      return authority.indexOf('@') !== -1;
    }

    function loadImageUrl(useCompatibilityService) {
      var url = urlInput.value.replace(/^\s+|\s+$/g, '');
      if (!url) {
        resetPhotoLoad('Enter a direct HTTPS image URL.', true);
        return;
      }
      if (!/^https:\/\//i.test(url)) {
        resetPhotoLoad('Use a direct HTTPS image URL.', true);
        return;
      }
      if (hasEmbeddedCredentials(url)) {
        resetPhotoLoad(
          'Remove the username or password from the image URL.', true);
        return;
      }

      var viaCompatibility = useCompatibilityService === true;
      var generation = beginPhotoLoad(
        viaCompatibility ?
          'Loading public image through wsrv.nl…' :
          'Loading and preparing image URL…',
        viaCompatibility ? null : function(timedOutGeneration) {
          offerCompatibilityRetry(
            timedOutGeneration,
            'Direct image loading timed out. Retry through wsrv.nl below.');
        });
      var image = new Image();
      image.crossOrigin = 'anonymous';
      if (typeof image.referrerPolicy !== 'undefined') {
        image.referrerPolicy = 'no-referrer';
      }
      image.onerror = function() {
        if (viaCompatibility) {
          failPhotoLoad(
            generation,
            'wsrv.nl could not fetch that image. Check that it is a public, direct image URL.');
        } else {
          offerCompatibilityRetry(generation);
        }
      };
      image.onload = function() {
        prepareImage(
          image,
          generation,
          viaCompatibility ? 'URL via wsrv.nl' : 'URL',
          viaCompatibility ? null : function() {
            offerCompatibilityRetry(generation);
          });
      };
      image.src = viaCompatibility ? compatibilityUrl(url) : url;
    }

    urlButton.addEventListener('click', function() {
      loadImageUrl(false);
    });
    urlProxyButton.addEventListener('click', function() {
      loadImageUrl(true);
    });
    urlInput.addEventListener('input', function() {
      resetPhotoLoad('URL changed. Tap Load image URL to prepare it.', false);
    });
    urlInput.addEventListener('keydown', function(event) {
      var key = event.key || event.keyCode;
      if (key === 'Enter' || key === 13) {
        event.preventDefault();
        loadImageUrl(false);
      }
    });

    if (!watchInfo || !watchInfo.platform) {
      setStatus('Watch model unavailable; using the 144×168 crop.', false);
    }
  });
};
