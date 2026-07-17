'use strict';

var ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
var LOOKUP = null;

function lookupTable() {
  if (LOOKUP) {
    return LOOKUP;
  }
  LOOKUP = {};
  for (var i = 0; i < ALPHABET.length; i += 1) {
    LOOKUP[ALPHABET.charAt(i)] = i;
  }
  return LOOKUP;
}

exports.decode = function(input) {
  var value = String(input || '').replace(/\s/g, '');
  if (!value || value.length % 4 !== 0) {
    throw new Error('Invalid base64 length');
  }

  var padding = 0;
  if (value.charAt(value.length - 1) === '=') {
    padding += 1;
  }
  if (value.charAt(value.length - 2) === '=') {
    padding += 1;
  }

  var output = new Uint8Array(value.length / 4 * 3 - padding);
  var table = lookupTable();
  var outputOffset = 0;

  for (var offset = 0; offset < value.length; offset += 4) {
    var a = table[value.charAt(offset)];
    var b = table[value.charAt(offset + 1)];
    var cChar = value.charAt(offset + 2);
    var dChar = value.charAt(offset + 3);
    var c = cChar === '=' ? 0 : table[cChar];
    var d = dChar === '=' ? 0 : table[dChar];
    if (typeof a === 'undefined' || typeof b === 'undefined' ||
        typeof c === 'undefined' || typeof d === 'undefined') {
      throw new Error('Invalid base64 character');
    }

    var combined = (a << 18) | (b << 12) | (c << 6) | d;
    if (outputOffset < output.length) {
      output[outputOffset] = (combined >> 16) & 0xFF;
      outputOffset += 1;
    }
    if (outputOffset < output.length) {
      output[outputOffset] = (combined >> 8) & 0xFF;
      outputOffset += 1;
    }
    if (outputOffset < output.length) {
      output[outputOffset] = combined & 0xFF;
      outputOffset += 1;
    }
  }

  return output;
};
