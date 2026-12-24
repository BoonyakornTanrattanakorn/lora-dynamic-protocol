#include "messages.h"

#include "phy.h"

namespace ldp {

static const uint8_t kDataTag = 0xD1;
static const uint8_t kReportTag = 0xE1;

size_t encodeData(const DataPacket& m, uint8_t linkId, const void* user, size_t userLen,
                  const Config& c, uint8_t* out, size_t cap) {
  if (cap < c.payload || c.payload < kDataHeaderBytes) return 0;
  out[0] = kDataTag;
  out[1] = linkId;
  out[2] = static_cast<uint8_t>(m.header.p | (m.header.prev << 3) | (m.header.confirmed ? 0x40 : 0));
  out[3] = m.header.miss;
  out[4] = m.k;
  out[5] = static_cast<uint8_t>(m.cycle & 0xFF);
  out[6] = static_cast<uint8_t>(m.cycle >> 8);
  const uint8_t* src = static_cast<const uint8_t*>(user);
  for (size_t i = kDataHeaderBytes; i < c.payload; i++) {
    const size_t j = i - kDataHeaderBytes;
    out[i] = j < userLen ? src[j] : 0;
  }
  return c.payload;
}

size_t encodeReport(const Report& m, uint8_t linkId, const Config& c, uint8_t* out, size_t cap) {
  if (cap < c.reportBytes || c.reportBytes < kReportMinBytes) return 0;
  out[0] = kReportTag;
  out[1] = linkId;
  out[2] = m.request;
  out[3] = static_cast<uint8_t>(m.cycle & 0xFF);
  out[4] = static_cast<uint8_t>(m.cycle >> 8);
  for (size_t i = kReportMinBytes; i < c.reportBytes; i++) out[i] = 0;
  return c.reportBytes;
}

bool decodeData(const uint8_t* in, size_t len, uint8_t linkId, const Config& c, DataPacket& m) {
  if (len != c.payload || len < kDataHeaderBytes || in[0] != kDataTag || in[1] != linkId) return false;
  const uint8_t p = in[2] & 7, prev = (in[2] >> 3) & 7;
  if ((in[2] & 0x80) || p >= c.profiles || prev >= c.profiles) return false;
  if (in[4] >= packetsPerCycle(c.ladder[p], c)) return false;
  m.header.p = p;
  m.header.prev = prev;
  m.header.confirmed = (in[2] & 0x40) != 0;
  m.header.miss = in[3];
  m.k = in[4];
  m.cycle = static_cast<uint16_t>(in[5] | (in[6] << 8));
  return true;
}

bool decodeReport(const uint8_t* in, size_t len, uint8_t linkId, const Config& c, Report& m) {
  if (len != c.reportBytes || len < kReportMinBytes || in[0] != kReportTag || in[1] != linkId) return false;
  if (in[2] >= c.profiles) return false;
  m.request = in[2];
  m.cycle = static_cast<uint16_t>(in[3] | (in[4] << 8));
  return true;
}

}  // namespace ldp
