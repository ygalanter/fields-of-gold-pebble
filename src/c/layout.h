#pragma once

#include <pebble.h>

#if defined(PBL_PLATFORM_BASALT)
  #define DIGIT_WIDTH 60
  #define DIGIT_HEIGHT 69
  #define DIGIT_LEFT_X 9
  #define DIGIT_RIGHT_X 75
  #define DIGIT_TOP_Y 11
  #define DIGIT_BOTTOM_Y 88
#elif defined(PBL_PLATFORM_CHALK)
  #define DIGIT_WIDTH 59
  #define DIGIT_HEIGHT 69
  #define DIGIT_LEFT_X 30
  #define DIGIT_RIGHT_X 91
  #define DIGIT_TOP_Y 20
  #define DIGIT_BOTTOM_Y 91
#elif defined(PBL_PLATFORM_EMERY)
  #define DIGIT_WIDTH 84
  #define DIGIT_HEIGHT 97
  #define DIGIT_LEFT_X 11
  #define DIGIT_RIGHT_X 105
  #define DIGIT_TOP_Y 11
  #define DIGIT_BOTTOM_Y 120
#elif defined(PBL_PLATFORM_GABBRO)
  #define DIGIT_WIDTH 85
  #define DIGIT_HEIGHT 99
  #define DIGIT_LEFT_X 44
  #define DIGIT_RIGHT_X 131
  #define DIGIT_TOP_Y 30
  #define DIGIT_BOTTOM_Y 131
#else
  #error "Fields of Gold supports color Pebble platforms only"
#endif

static inline GRect digit_frame(GRect bounds, uint8_t position) {
  (void)bounds;
  return GRect(
      (position & 1) ? DIGIT_RIGHT_X : DIGIT_LEFT_X,
      (position & 2) ? DIGIT_BOTTOM_Y : DIGIT_TOP_Y,
      DIGIT_WIDTH,
      DIGIT_HEIGHT);
}
