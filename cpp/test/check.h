// The whole test framework. Unlike assert(), it works with NDEBUG too.
// CHECK(condition) or CHECK(condition, "printf format", ...)
#ifndef LDP_CHECK_H
#define LDP_CHECK_H

#include <stdarg.h>
#include <stdio.h>

static int g_checks = 0, g_failures = 0;

#define CHECK(...) check(__FILE__, __LINE__, #__VA_ARGS__, __VA_ARGS__)

static void check(const char* file, int line, const char* text, bool ok, const char* format = "", ...) {
  g_checks++;
  if (ok || ++g_failures > 20) return;
  printf("FAIL %s:%d: %s  ", file, line, text);
  va_list args;
  va_start(args, format);
  vprintf(format, args);
  va_end(args);
  printf("\n");
}

static int report() {
  printf("%d checks, %d failures\n", g_checks, g_failures);
  return g_failures ? 1 : 0;
}

#endif
