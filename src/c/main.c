#include <pebble.h>

#include "layout.h"

#ifndef MIN
  #define MIN(a, b) ((a) < (b) ? (a) : (b))
#endif
#ifndef MAX
  #define MAX(a, b) ((a) > (b) ? (a) : (b))
#endif
#ifndef CLAMP
  #define CLAMP(value, low, high) (MAX((low), MIN((value), (high))))
#endif

enum {
  PRESET_COUNT = 6,
  CUSTOM_BACKGROUND = 6,
  DEFAULT_BACKGROUND = 4,
  DEFAULT_SHADE = 70,
  IMAGE_HEADER_SIZE = 12,
  IMAGE_PALETTE_SIZE = 16,
  IMAGE_CHUNK_SIZE = 256,
  IMAGE_REQUEST_RETRIES = 3,
  IMAGE_REQUEST_DELAY_MS = 1500,
  IMAGE_TRANSFER_TIMEOUT_MS = 10000,
};

enum PersistKey {
  PERSIST_BACKGROUND = 100,
  PERSIST_SHADE = 101,
  PERSIST_LAST_PRESET = 102,
  PERSIST_PHOTO_PENDING_CHECKSUM = 103,
  PERSIST_PHOTO_ACTIVE_SLOT = 899,
  PERSIST_PHOTO_META_SLOT_0 = 900,
  PERSIST_PHOTO_META_SLOT_1 = 901,
  PERSIST_PHOTO_DATA_SLOT_0 = 1000,
  PERSIST_PHOTO_DATA_SLOT_1 = 2000,
};

enum {
  PHOTO_MAGIC = 0x464F4744,  // "FOGD"
  PHOTO_VERSION = 1,
};

typedef struct __attribute__((__packed__)) {
  uint32_t magic;
  uint16_t version;
  uint16_t width;
  uint16_t height;
  uint32_t length;
  uint16_t checksum;
} PhotoMetadata;

static const uint32_t s_background_resources[PRESET_COUNT] = {
  RESOURCE_ID_BG_AQUARIUM,
  RESOURCE_ID_BG_LEOPARD,
  RESOURCE_ID_BG_PARADISE,
  RESOURCE_ID_BG_PASTURE,
  RESOURCE_ID_BG_SEASUNSET,
  RESOURCE_ID_BG_SUNBEAMS,
};

static const uint32_t s_digit_resources[10] = {
  RESOURCE_ID_DIGIT_0,
  RESOURCE_ID_DIGIT_1,
  RESOURCE_ID_DIGIT_2,
  RESOURCE_ID_DIGIT_3,
  RESOURCE_ID_DIGIT_4,
  RESOURCE_ID_DIGIT_5,
  RESOURCE_ID_DIGIT_6,
  RESOURCE_ID_DIGIT_7,
  RESOURCE_ID_DIGIT_8,
  RESOURCE_ID_DIGIT_9,
};

// A void-and-cluster threshold map keeps RGB222 rounding noise visually even
// without the conspicuous lattice produced by a small Bayer matrix.
static const uint8_t s_blue_noise_16x16[256] = {
  162, 250,  47, 166,  64, 114, 171,  80, 140, 249, 118,  22, 243,  87, 215, 105,
   65, 117,  91, 218, 136, 241,  33, 224,   0,  72, 206, 169, 137,  44, 180,  27,
  202,  35, 175,   1,  76, 155,  57, 189, 109, 151,  50,  92, 221,  70, 148, 230,
  129, 242, 141, 193, 226,  98, 205, 125,  38, 176, 239,  12, 188, 112,  19,  85,
    9, 103,  68,  30, 116,  51,  20, 251,  86, 213,  62, 128,  39, 252, 157, 195,
   60, 172, 207, 154, 245, 179, 134, 163,   8, 143, 100, 164, 203,  96,  52, 236,
  115, 225,  48,  93,   6,  79, 229,  67, 196, 223,  26, 233,  75,   2, 183, 142,
   81,  15, 127, 216, 191, 149,  31, 107,  42, 122,  55, 178, 145, 124, 219,  29,
  194, 240, 146,  36,  71, 121, 201, 168, 244, 186,  90,  21, 248, 104,  69, 165,
  108,  53, 182, 101, 246,  16, 222,  84,  13, 132, 212, 159,  58, 208,  40, 234,
  152,  89,  25, 210, 161,  56, 139,  45, 153,  63, 235, 119,  11, 170, 133,   5,
  200, 253, 135,  66, 111, 187,  95, 254, 173, 106,  34,  78, 198,  94, 227,  77,
  113,  18, 177, 232,   3, 217,  32, 199,   7, 220, 190, 147, 255,  28, 184,  46,
  214,  61, 156,  43,  83, 150, 131,  73, 120,  54, 130,  17,  74, 110, 144, 167,
   82, 228,  97, 123, 247, 181,  49, 237, 160,  88, 231, 174, 211,  59, 238,  37,
   10, 138, 192,  23, 209,  14, 102, 204,  24, 185,  41,  99, 158,   4, 126, 197,
};

static Window *s_window;
static Layer *s_face_layer;
static GBitmap *s_background;
static GBitmap *s_digit_masks[4];
static int8_t s_digits[4] = {-1, -1, -1, -1};

static uint8_t *s_custom_data;
static bool s_background_is_custom;
static bool s_custom_refresh_needed;
static int8_t s_loaded_photo_slot = -1;
static int8_t s_visible_preset = -1;

static uint8_t s_background_choice = DEFAULT_BACKGROUND;
static uint8_t s_last_preset = DEFAULT_BACKGROUND;
static uint8_t s_shade = DEFAULT_SHADE;

static bool s_transfer_active;
static uint8_t *s_transfer_data;
static uint32_t s_transfer_length;
static uint32_t s_transfer_received;
static uint16_t s_transfer_checksum;
static uint16_t s_transfer_running_checksum;
static AppTimer *s_transfer_timer;

static AppTimer *s_request_timer;
static uint8_t s_request_attempts;

static uint16_t read_le16(const uint8_t *data) {
  return (uint16_t)data[0] | ((uint16_t)data[1] << 8);
}

static uint16_t image_checksum(const uint8_t *data, uint32_t length) {
  uint16_t sum = 0;
  for (uint32_t i = 0; i < length; ++i) {
    sum = (uint16_t)(sum + data[i]);
  }
  return sum;
}

static uint32_t expected_image_length(uint16_t width, uint16_t height) {
  const uint32_t row_size = (width + 1) / 2;
  return IMAGE_HEADER_SIZE + row_size * height + IMAGE_PALETTE_SIZE;
}

static bool validate_image_data(const uint8_t *data, uint32_t length,
                                uint16_t width, uint16_t height) {
  if (!data || width != PBL_DISPLAY_WIDTH || height != PBL_DISPLAY_HEIGHT ||
      length != expected_image_length(width, height)) {
    return false;
  }

  const uint16_t row_size = read_le16(data);
  const uint16_t flags = read_le16(data + 2);
  const uint16_t origin_x = read_le16(data + 4);
  const uint16_t origin_y = read_le16(data + 6);
  const uint16_t image_width = read_le16(data + 8);
  const uint16_t image_height = read_le16(data + 10);

  return row_size == (uint16_t)((width + 1) / 2) &&
         flags == 0x1008 &&
         origin_x == 0 && origin_y == 0 &&
         image_width == width && image_height == height;
}

static void destroy_background(void) {
  if (s_background) {
    gbitmap_destroy(s_background);
    s_background = NULL;
  }
  if (s_custom_data) {
    free(s_custom_data);
    s_custom_data = NULL;
  }
  s_background_is_custom = false;
  s_visible_preset = -1;
}

static bool load_preset(uint8_t preset) {
  if (preset >= PRESET_COUNT) {
    preset = DEFAULT_BACKGROUND;
  }
  if (s_background && !s_background_is_custom && s_visible_preset == preset) {
    return true;
  }

  destroy_background();
  s_background = gbitmap_create_with_resource(s_background_resources[preset]);
  if (!s_background && preset != DEFAULT_BACKGROUND) {
    preset = DEFAULT_BACKGROUND;
    s_background = gbitmap_create_with_resource(s_background_resources[preset]);
  }
  if (s_background) {
    s_visible_preset = preset;
  }
  if (s_face_layer) {
    layer_mark_dirty(s_face_layer);
  }
  return s_background != NULL;
}

static int photo_meta_key(uint8_t slot) {
  return slot == 0 ? PERSIST_PHOTO_META_SLOT_0 : PERSIST_PHOTO_META_SLOT_1;
}

static int photo_data_base_key(uint8_t slot) {
  return slot == 0 ? PERSIST_PHOTO_DATA_SLOT_0 : PERSIST_PHOTO_DATA_SLOT_1;
}

static bool supports_photo_persistence(void) {
  const uint32_t image_length =
      expected_image_length(PBL_DISPLAY_WIDTH, PBL_DISPLAY_HEIGHT);
  const uint32_t required = 2 * image_length + 2 * sizeof(PhotoMetadata) +
                            5 * sizeof(int32_t) + 1024;
  return persist_get_max_size() >= required;
}

static bool remember_pending_photo(uint16_t checksum) {
  if (!supports_photo_persistence()) {
    return false;
  }
  if (persist_exists(PERSIST_PHOTO_PENDING_CHECKSUM) &&
      (uint16_t)persist_read_int(PERSIST_PHOTO_PENDING_CHECKSUM) == checksum) {
    return true;
  }
  const int result =
      persist_write_int(PERSIST_PHOTO_PENDING_CHECKSUM, checksum);
  if (result != (int)sizeof(int32_t)) {
    APP_LOG(APP_LOG_LEVEL_WARNING,
            "Could not record pending photo checksum (%d)", result);
    return false;
  }
  return true;
}

static bool read_photo_slot(uint8_t slot) {
  PhotoMetadata metadata;
  const int metadata_size = persist_read_data(photo_meta_key(slot), &metadata,
                                               sizeof(metadata));
  if (metadata_size != (int)sizeof(metadata) ||
      metadata.magic != PHOTO_MAGIC || metadata.version != PHOTO_VERSION ||
      metadata.width != PBL_DISPLAY_WIDTH || metadata.height != PBL_DISPLAY_HEIGHT ||
      metadata.length != expected_image_length(PBL_DISPLAY_WIDTH, PBL_DISPLAY_HEIGHT)) {
    return false;
  }

  uint8_t *data = malloc(metadata.length);
  if (!data) {
    return false;
  }

  const int base_key = photo_data_base_key(slot);
  uint32_t offset = 0;
  while (offset < metadata.length) {
    const uint16_t chunk_length =
        (uint16_t)MIN((uint32_t)IMAGE_CHUNK_SIZE, metadata.length - offset);
    const int result = persist_read_data(base_key + offset / IMAGE_CHUNK_SIZE,
                                         data + offset, chunk_length);
    if (result != chunk_length) {
      free(data);
      return false;
    }
    offset += chunk_length;
  }

  if (image_checksum(data, metadata.length) != metadata.checksum ||
      !validate_image_data(data, metadata.length, metadata.width, metadata.height)) {
    free(data);
    return false;
  }

  GBitmap *bitmap = gbitmap_create_with_data(data);
  if (!bitmap) {
    free(data);
    return false;
  }

  destroy_background();
  s_custom_data = data;
  s_background = bitmap;
  s_background_is_custom = true;
  s_loaded_photo_slot = slot;
  s_custom_refresh_needed = false;
  if (persist_exists(PERSIST_PHOTO_PENDING_CHECKSUM)) {
    const uint16_t pending =
        (uint16_t)persist_read_int(PERSIST_PHOTO_PENDING_CHECKSUM);
    if (pending == metadata.checksum) {
      persist_delete(PERSIST_PHOTO_PENDING_CHECKSUM);
    } else {
      // An update began but never committed. Keep the previous valid photo visible
      // while asking the phone for its newer cached copy.
      s_custom_refresh_needed = true;
    }
  }
  return true;
}

static bool load_persisted_photo(void) {
  if (!supports_photo_persistence()) {
    return false;
  }

  int active = persist_exists(PERSIST_PHOTO_ACTIVE_SLOT)
                   ? persist_read_int(PERSIST_PHOTO_ACTIVE_SLOT)
                   : -1;
  if (active == 0 || active == 1) {
    if (read_photo_slot((uint8_t)active)) {
      return true;
    }
    const uint8_t fallback = (uint8_t)(1 - active);
    if (!read_photo_slot(fallback)) {
      return false;
    }
    if (persist_write_int(PERSIST_PHOTO_ACTIVE_SLOT, fallback) !=
        (int)sizeof(int32_t)) {
      APP_LOG(APP_LOG_LEVEL_WARNING,
              "Could not repair active photo slot marker");
    }
    return true;
  }
  for (uint8_t slot = 0; slot < 2; ++slot) {
    if (!read_photo_slot(slot)) {
      continue;
    }
    if (persist_write_int(PERSIST_PHOTO_ACTIVE_SLOT, slot) !=
        (int)sizeof(int32_t)) {
      APP_LOG(APP_LOG_LEVEL_WARNING,
              "Could not initialize active photo slot marker");
    }
    return true;
  }
  return false;
}

static bool persist_photo(const uint8_t *data, uint32_t length,
                          uint16_t checksum) {
  if (!supports_photo_persistence()) {
    return false;
  }

  int current = s_loaded_photo_slot;
  if (current != 0 && current != 1) {
    current = persist_exists(PERSIST_PHOTO_ACTIVE_SLOT)
                  ? persist_read_int(PERSIST_PHOTO_ACTIVE_SLOT)
                  : -1;
  }
  const uint8_t slot = current == 0 ? 1 : 0;
  const int base_key = photo_data_base_key(slot);

  uint32_t offset = 0;
  while (offset < length) {
    const uint16_t chunk_length =
        (uint16_t)MIN((uint32_t)IMAGE_CHUNK_SIZE, length - offset);
    const int result = persist_write_data(base_key + offset / IMAGE_CHUNK_SIZE,
                                          data + offset, chunk_length);
    if (result != chunk_length) {
      APP_LOG(APP_LOG_LEVEL_WARNING,
              "Photo persist failed at %lu (%d)",
              (unsigned long)offset, result);
      return false;
    }
    offset += chunk_length;
  }

  const PhotoMetadata metadata = {
    .magic = PHOTO_MAGIC,
    .version = PHOTO_VERSION,
    .width = PBL_DISPLAY_WIDTH,
    .height = PBL_DISPLAY_HEIGHT,
    .length = length,
    .checksum = checksum,
  };
  if (persist_write_data(photo_meta_key(slot), &metadata, sizeof(metadata)) !=
      (int)sizeof(metadata)) {
    return false;
  }

  // Write the active-slot marker last. The previous slot remains valid if an
  // earlier chunk or metadata write is interrupted or fails.
  if (persist_write_int(PERSIST_PHOTO_ACTIVE_SLOT, slot) !=
      (int)sizeof(int32_t)) {
    return false;
  }
  s_loaded_photo_slot = slot;
  return true;
}

static GColor sample_bitmap(const GBitmap *bitmap, int16_t x, int16_t y) {
  if (!bitmap) {
    return GColorBlack;
  }
  const GRect bounds = gbitmap_get_bounds(bitmap);
  if (x < 0 || y < 0 || x >= bounds.size.w || y >= bounds.size.h) {
    return GColorBlack;
  }

  const uint8_t *row = gbitmap_get_data(bitmap) +
                       (uint32_t)y * gbitmap_get_bytes_per_row(bitmap);
  const GBitmapFormat format = gbitmap_get_format(bitmap);
  uint8_t index = 0;

  switch (format) {
    case GBitmapFormat1BitPalette:
      index = (row[x >> 3] >> (7 - (x & 7))) & 0x01;
      break;
    case GBitmapFormat2BitPalette:
      index = (row[x >> 2] >> (6 - 2 * (x & 3))) & 0x03;
      break;
    case GBitmapFormat4BitPalette:
      index = (row[x >> 1] >> (4 - 4 * (x & 1))) & 0x0F;
      break;
    case GBitmapFormat8Bit:
      return (GColor){.argb = row[x]};
    default:
      return GColorBlack;
  }

  GColor *palette = gbitmap_get_palette(bitmap);
  return palette ? palette[index] : GColorBlack;
}

static bool digit_contains_pixel(uint8_t position, int16_t x, int16_t y,
                                 GRect face_bounds) {
  const GRect frame = digit_frame(face_bounds, position);
  if (!grect_contains_point(&frame, &GPoint(x, y)) || !s_digit_masks[position]) {
    return false;
  }
  const GColor color = sample_bitmap(s_digit_masks[position],
                                     x - frame.origin.x, y - frame.origin.y);
  return color.a > 0 && (color.r || color.g || color.b);
}

static GColor darken_color(GColor source, int16_t x, int16_t y) {
  if (s_shade == 0) {
    source.a = 3;
    return source;
  }
  if (s_shade >= 100) {
    return GColorBlack;
  }

  const uint8_t threshold =
      s_blue_noise_16x16[((y & 15) << 4) | (x & 15)];
  const uint8_t retained = 100 - s_shade;
  GColor result = GColorBlack;
  const uint8_t components[3] = {source.r, source.g, source.b};
  uint8_t darkened[3];

  for (uint8_t i = 0; i < 3; ++i) {
    const uint16_t scaled = components[i] * retained;
    uint8_t value = scaled / 100;
    const uint8_t remainder = scaled % 100;
    if ((uint32_t)remainder * 256 > (uint32_t)threshold * 100 + 50) {
      ++value;
    }
    darkened[i] = MIN(value, components[i]);
  }

  result.a = 3;
  result.r = darkened[0];
  result.g = darkened[1];
  result.b = darkened[2];
  return result;
}

static void face_update_proc(Layer *layer, GContext *ctx) {
  const GRect bounds = layer_get_bounds(layer);
  if (!s_background) {
    graphics_context_set_fill_color(ctx, GColorBlack);
    graphics_fill_rect(ctx, bounds, 0, GCornerNone);
    return;
  }

  // Round platforms expose their framebuffer as GBitmapFormat8BitCircular;
  // capture the native format and address each safe row through row info.
  GBitmap *framebuffer = graphics_capture_frame_buffer(ctx);
  if (!framebuffer) {
    return;
  }

  for (int16_t y = 0; y < bounds.size.h; ++y) {
    GBitmapDataRowInfo row = gbitmap_get_data_row_info(framebuffer, y);
    const int16_t min_x = MAX((int16_t)0, row.min_x);
    const int16_t max_x = MIN((int16_t)(bounds.size.w - 1), row.max_x);
    for (int16_t x = min_x; x <= max_x; ++x) {
      GColor color = sample_bitmap(s_background, x, y);
      bool in_digit = false;
      for (uint8_t position = 0; position < 4 && !in_digit; ++position) {
        in_digit = digit_contains_pixel(position, x, y, bounds);
      }
      if (!in_digit) {
        color = darken_color(color, x, y);
      } else {
        color.a = 3;
      }
      row.data[x] = color.argb;
    }
  }

  graphics_release_frame_buffer(ctx, framebuffer);
}

static void set_digit(uint8_t position, uint8_t value) {
  if (position >= 4 || value > 9 || s_digits[position] == value) {
    return;
  }
  if (s_digit_masks[position]) {
    gbitmap_destroy(s_digit_masks[position]);
  }
  s_digit_masks[position] = gbitmap_create_with_resource(s_digit_resources[value]);
  s_digits[position] = s_digit_masks[position] ? value : -1;
}

static void update_time(struct tm *tick_time) {
  time_t now;
  if (!tick_time) {
    now = time(NULL);
    tick_time = localtime(&now);
  }

  int hour = tick_time->tm_hour;
  if (!clock_is_24h_style()) {
    hour %= 12;
    if (hour == 0) {
      hour = 12;
    }
  }

  set_digit(0, hour / 10);
  set_digit(1, hour % 10);
  set_digit(2, tick_time->tm_min / 10);
  set_digit(3, tick_time->tm_min % 10);
  if (s_face_layer) {
    layer_mark_dirty(s_face_layer);
  }
}

static void tick_handler(struct tm *tick_time, TimeUnits units_changed) {
  update_time(tick_time);
}

static void schedule_image_request(void);
static void fail_transfer(const char *reason);

static void cancel_transfer_timer(void) {
  if (s_transfer_timer) {
    app_timer_cancel(s_transfer_timer);
    s_transfer_timer = NULL;
  }
}

static void cancel_transfer(void) {
  cancel_transfer_timer();
  if (s_transfer_data) {
    free(s_transfer_data);
    s_transfer_data = NULL;
  }
  s_transfer_active = false;
  s_transfer_length = 0;
  s_transfer_received = 0;
  s_transfer_checksum = 0;
  s_transfer_running_checksum = 0;
}

static void transfer_timeout_callback(void *context) {
  s_transfer_timer = NULL;
  if (s_transfer_active) {
    fail_transfer("timeout");
  }
}

static bool refresh_transfer_timeout(void) {
  cancel_transfer_timer();
  if (!s_transfer_active) {
    return true;
  }
  s_transfer_timer = app_timer_register(IMAGE_TRANSFER_TIMEOUT_MS,
                                        transfer_timeout_callback, NULL);
  return s_transfer_timer != NULL;
}

static bool needs_phone_photo(void) {
  return s_background_choice == CUSTOM_BACKGROUND &&
         (!s_background_is_custom || s_custom_refresh_needed);
}

static void request_image_callback(void *context) {
  s_request_timer = NULL;
  if (!needs_phone_photo() || s_transfer_active ||
      !connection_service_peek_pebble_app_connection()) {
    return;
  }

  DictionaryIterator *out;
  AppMessageResult result = app_message_outbox_begin(&out);
  if (result == APP_MSG_OK) {
    dict_write_uint8(out, MESSAGE_KEY_IMAGE_REQUEST, 1);
    result = app_message_outbox_send();
  }
  ++s_request_attempts;
  // Keep retrying until IMAGE_BEGIN arrives. A successful enqueue does not
  // guarantee that the phone received the request.
  if (s_request_attempts < IMAGE_REQUEST_RETRIES) {
    schedule_image_request();
  }
}

static void schedule_image_request(void) {
  if (s_request_timer || s_request_attempts >= IMAGE_REQUEST_RETRIES ||
      !needs_phone_photo()) {
    return;
  }
  s_request_timer = app_timer_register(IMAGE_REQUEST_DELAY_MS,
                                       request_image_callback, NULL);
  if (!s_request_timer) {
    APP_LOG(APP_LOG_LEVEL_WARNING, "Could not schedule image request");
  }
}

static void show_custom_or_fallback(bool request_if_missing) {
  if (!s_background_is_custom && !load_persisted_photo()) {
    s_custom_refresh_needed = true;
    load_preset(s_last_preset);
  }
  if (request_if_missing && needs_phone_photo()) {
    s_request_attempts = 0;
    schedule_image_request();
  }
  if (s_face_layer) {
    layer_mark_dirty(s_face_layer);
  }
}

static void begin_transfer(uint16_t width, uint16_t height, uint32_t length,
                           uint16_t checksum) {
  if (s_background_choice != CUSTOM_BACKGROUND ||
      width != PBL_DISPLAY_WIDTH || height != PBL_DISPLAY_HEIGHT ||
      length != expected_image_length(width, height)) {
    APP_LOG(APP_LOG_LEVEL_WARNING, "Rejected image metadata %ux%u/%lu",
            width, height, (unsigned long)length);
    return;
  }

  if (s_request_timer) {
    app_timer_cancel(s_request_timer);
    s_request_timer = NULL;
  }
  cancel_transfer();
  s_custom_refresh_needed = true;
  remember_pending_photo(checksum);
  s_transfer_data = malloc(length);
  if (!s_transfer_data) {
    APP_LOG(APP_LOG_LEVEL_ERROR, "Cannot allocate %lu image bytes",
            (unsigned long)length);
    schedule_image_request();
    return;
  }

  // A valid transaction gets a fresh recovery budget only after the receive
  // buffer exists. Persistent low memory must not create an endless resend loop.
  s_request_attempts = 0;
  s_transfer_active = true;
  s_transfer_length = length;
  s_transfer_received = 0;
  s_transfer_checksum = checksum;
  s_transfer_running_checksum = 0;
  if (!refresh_transfer_timeout()) {
    fail_transfer("timer allocation");
  }
}

static void fail_transfer(const char *reason) {
  APP_LOG(APP_LOG_LEVEL_WARNING, "Image transfer failed: %s", reason);
  cancel_transfer();
  if (!s_background) {
    load_preset(s_last_preset);
  }
  if (s_background_choice == CUSTOM_BACKGROUND) {
    schedule_image_request();
  }
}

static void finish_transfer(uint32_t length, uint16_t checksum) {
  // A phone-side retry can deliver an END whose first copy already committed.
  // Treat that as idempotent instead of discarding the completed photo.
  if (!s_transfer_active) {
    return;
  }
  if (length != s_transfer_length ||
      checksum != s_transfer_checksum || s_transfer_received != s_transfer_length ||
      s_transfer_running_checksum != s_transfer_checksum ||
      !validate_image_data(s_transfer_data, s_transfer_length,
                           PBL_DISPLAY_WIDTH, PBL_DISPLAY_HEIGHT)) {
    fail_transfer("validation");
    return;
  }

  GBitmap *bitmap = gbitmap_create_with_data(s_transfer_data);
  if (!bitmap) {
    fail_transfer("bitmap");
    return;
  }

  uint8_t *new_data = s_transfer_data;
  s_transfer_data = NULL;
  cancel_transfer_timer();
  s_transfer_active = false;

  destroy_background();
  s_custom_data = new_data;
  s_background = bitmap;
  s_background_is_custom = true;
  s_custom_refresh_needed = false;
  s_visible_preset = -1;
  const bool stored = persist_photo(s_custom_data, s_transfer_length,
                                    s_transfer_checksum);
  if (stored) {
    persist_delete(PERSIST_PHOTO_PENDING_CHECKSUM);
  } else if (supports_photo_persistence() &&
             !remember_pending_photo(s_transfer_checksum)) {
    // If even the pending marker cannot be retained, invalidate old slot
    // metadata so a restart requests the selected phone-backed image instead
    // of silently showing an older photo.
    persist_delete(PERSIST_PHOTO_META_SLOT_0);
    persist_delete(PERSIST_PHOTO_META_SLOT_1);
    persist_delete(PERSIST_PHOTO_ACTIVE_SLOT);
    s_loaded_photo_slot = -1;
  }
  APP_LOG(APP_LOG_LEVEL_INFO, "Custom image ready%s",
          stored ? " and persisted" : " (phone-backed)");
  if (s_face_layer) {
    layer_mark_dirty(s_face_layer);
  }
}

static int32_t tuple_integer(const Tuple *tuple) {
  if (!tuple) {
    return 0;
  }
  switch (tuple->type) {
    case TUPLE_INT:
      return tuple->value->int32;
    case TUPLE_UINT:
      return (int32_t)tuple->value->uint32;
    default:
      return 0;
  }
}

static void inbox_received_handler(DictionaryIterator *iterator, void *context) {
  Tuple *background = dict_find(iterator, MESSAGE_KEY_BACKGROUND);
  Tuple *shade = dict_find(iterator, MESSAGE_KEY_SHADE);

  if (shade) {
    s_shade = (uint8_t)CLAMP(tuple_integer(shade), 0, 100);
    persist_write_int(PERSIST_SHADE, s_shade);
    if (s_face_layer) {
      layer_mark_dirty(s_face_layer);
    }
  }

  if (background) {
    const uint8_t choice = (uint8_t)CLAMP(tuple_integer(background), 0,
                                          CUSTOM_BACKGROUND);
    s_background_choice = choice;
    persist_write_int(PERSIST_BACKGROUND, choice);
    if (choice < PRESET_COUNT) {
      cancel_transfer();
      s_last_preset = choice;
      persist_write_int(PERSIST_LAST_PRESET, choice);
      load_preset(choice);
    } else {
      // A newly selected photo follows with IMAGE_BEGIN. If this save only
      // selected Custom, request the phone copy when no current photo exists.
      show_custom_or_fallback(true);
    }
  }

  Tuple *desired_checksum =
      dict_find(iterator, MESSAGE_KEY_IMAGE_DESIRED_CHECKSUM);
  if (desired_checksum && s_background_choice == CUSTOM_BACKGROUND) {
    const uint16_t checksum = (uint16_t)tuple_integer(desired_checksum);
    // A configuration update can arrive between chunks of an older stream.
    // Do not let that stream finish later and clear the newer pending marker.
    if (s_transfer_active && s_transfer_checksum != checksum) {
      cancel_transfer();
    }
    s_custom_refresh_needed = true;
    s_request_attempts = 0;
    remember_pending_photo(checksum);
    schedule_image_request();
  }

  Tuple *begin = dict_find(iterator, MESSAGE_KEY_IMAGE_BEGIN);
  if (begin && tuple_integer(begin)) {
    begin_transfer((uint16_t)tuple_integer(dict_find(iterator, MESSAGE_KEY_IMAGE_WIDTH)),
                   (uint16_t)tuple_integer(dict_find(iterator, MESSAGE_KEY_IMAGE_HEIGHT)),
                   (uint32_t)tuple_integer(dict_find(iterator, MESSAGE_KEY_IMAGE_LENGTH)),
                   (uint16_t)tuple_integer(dict_find(iterator, MESSAGE_KEY_IMAGE_CHECKSUM)));
  }

  Tuple *chunk = dict_find(iterator, MESSAGE_KEY_IMAGE_CHUNK);
  if (chunk) {
    const uint32_t offset =
        (uint32_t)tuple_integer(dict_find(iterator, MESSAGE_KEY_IMAGE_OFFSET));
    if (!s_transfer_active) {
      return;
    }
    if (chunk->type != TUPLE_BYTE_ARRAY || offset > s_transfer_received ||
        offset + chunk->length > s_transfer_length) {
      fail_transfer("chunk order");
      return;
    }
    if (offset < s_transfer_received) {
      // Pebble.sendAppMessage may report an ambiguous failure after delivery.
      // Accept a byte-identical retry of a fully received chunk.
      if (offset + chunk->length <= s_transfer_received &&
          memcmp(s_transfer_data + offset, chunk->value->data, chunk->length) == 0) {
        if (!refresh_transfer_timeout()) {
          fail_transfer("timer allocation");
        }
        return;
      }
      fail_transfer("chunk overlap");
      return;
    }
    memcpy(s_transfer_data + s_transfer_received, chunk->value->data, chunk->length);
    for (uint16_t i = 0; i < chunk->length; ++i) {
      s_transfer_running_checksum =
          (uint16_t)(s_transfer_running_checksum +
                     s_transfer_data[s_transfer_received + i]);
    }
    s_transfer_received += chunk->length;
    if (!refresh_transfer_timeout()) {
      fail_transfer("timer allocation");
    }
  }

  Tuple *end = dict_find(iterator, MESSAGE_KEY_IMAGE_END);
  if (end && tuple_integer(end)) {
    finish_transfer(
        (uint32_t)tuple_integer(dict_find(iterator, MESSAGE_KEY_IMAGE_LENGTH)),
        (uint16_t)tuple_integer(dict_find(iterator, MESSAGE_KEY_IMAGE_CHECKSUM)));
  }
}

static void inbox_dropped_handler(AppMessageResult reason, void *context) {
  APP_LOG(APP_LOG_LEVEL_WARNING, "AppMessage dropped: %d", reason);
  if (s_transfer_active) {
    fail_transfer("inbox dropped");
  }
}

static void outbox_failed_handler(DictionaryIterator *iterator,
                                  AppMessageResult reason, void *context) {
  APP_LOG(APP_LOG_LEVEL_WARNING, "AppMessage send failed: %d", reason);
  if (needs_phone_photo() && !s_transfer_active) {
    schedule_image_request();
  }
}

static void connection_handler(bool connected) {
  if (!connected && s_transfer_active) {
    fail_transfer("phone disconnected");
    return;
  }
  if (connected && needs_phone_photo() && !s_transfer_active) {
    s_request_attempts = 0;
    schedule_image_request();
  }
}

static void load_settings(void) {
  if (persist_exists(PERSIST_BACKGROUND)) {
    s_background_choice =
        (uint8_t)CLAMP(persist_read_int(PERSIST_BACKGROUND), 0,
                       CUSTOM_BACKGROUND);
  }
  if (persist_exists(PERSIST_SHADE)) {
    s_shade = (uint8_t)CLAMP(persist_read_int(PERSIST_SHADE), 0, 100);
  }
  if (persist_exists(PERSIST_LAST_PRESET)) {
    s_last_preset =
        (uint8_t)CLAMP(persist_read_int(PERSIST_LAST_PRESET), 0,
                       PRESET_COUNT - 1);
  }
}

static void window_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  s_face_layer = layer_create(layer_get_bounds(root));
  if (!s_face_layer) {
    APP_LOG(APP_LOG_LEVEL_ERROR, "Cannot allocate face layer");
    return;
  }
  layer_set_update_proc(s_face_layer, face_update_proc);
  layer_add_child(root, s_face_layer);

  if (s_background_choice == CUSTOM_BACKGROUND) {
    show_custom_or_fallback(true);
  } else {
    load_preset(s_background_choice);
  }
  update_time(NULL);
}

static void window_unload(Window *window) {
  if (s_request_timer) {
    app_timer_cancel(s_request_timer);
    s_request_timer = NULL;
  }
  cancel_transfer();
  for (uint8_t i = 0; i < 4; ++i) {
    if (s_digit_masks[i]) {
      gbitmap_destroy(s_digit_masks[i]);
      s_digit_masks[i] = NULL;
    }
  }
  destroy_background();
  if (s_face_layer) {
    layer_destroy(s_face_layer);
  }
  s_face_layer = NULL;
}

static void init(void) {
  load_settings();
  APP_LOG(APP_LOG_LEVEL_INFO, "Persistent capacity: %lu bytes",
          (unsigned long)persist_get_max_size());

  s_window = window_create();
  if (!s_window) {
    APP_LOG(APP_LOG_LEVEL_ERROR, "Cannot allocate window");
    return;
  }
  window_set_background_color(s_window, GColorBlack);
  window_set_window_handlers(s_window, (WindowHandlers){
    .load = window_load,
    .unload = window_unload,
  });

  tick_timer_service_subscribe(MINUTE_UNIT, tick_handler);
  connection_service_subscribe((ConnectionHandlers){
    .pebble_app_connection_handler = connection_handler,
  });

  app_message_register_inbox_received(inbox_received_handler);
  app_message_register_inbox_dropped(inbox_dropped_handler);
  app_message_register_outbox_failed(outbox_failed_handler);
  const uint32_t inbox_size = MIN((uint32_t)1024,
                                  app_message_inbox_size_maximum());
  const uint32_t outbox_size = MIN((uint32_t)128,
                                   app_message_outbox_size_maximum());
  AppMessageResult result = app_message_open(inbox_size, outbox_size);
  APP_LOG(result == APP_MSG_OK ? APP_LOG_LEVEL_INFO : APP_LOG_LEVEL_ERROR,
          "AppMessage buffers %lu/%lu: %d", (unsigned long)inbox_size,
          (unsigned long)outbox_size, result);

  window_stack_push(s_window, true);
}

static void deinit(void) {
  tick_timer_service_unsubscribe();
  connection_service_unsubscribe();
  app_message_deregister_callbacks();
  if (s_window) {
    window_destroy(s_window);
  }
}

int main(void) {
  init();
  if (!s_window) {
    return 1;
  }
  app_event_loop();
  deinit();
}
