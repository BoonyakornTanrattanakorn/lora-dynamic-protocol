// The bytes on air. Multi-byte fields are little-endian. LoRa's own CRC guards the contents.
//
// DATA (always Config::payload bytes)      REPORT (always Config::reportBytes bytes)
//   0    0xD1  type DATA, version 1          0    0xE1  type REPORT, version 1
//   1    link id                             1    link id
//   2    p | prev<<3 | confirmed<<6          2    requested profile
//   3    miss (stops at 255)                 3-4  cycle counter being answered
//   4    packet index in the cycle           5..  zero
//   5-6  cycle counter
//   7..  your data, zero padded
#ifndef LDP_MESSAGES_H
#define LDP_MESSAGES_H

#include <stddef.h>
#include <stdint.h>

#include "config.h"
#include "protocol.h"

namespace ldp {

const size_t kDataHeaderBytes = 7;
const size_t kReportMinBytes = 5;
const size_t kMaxPacketBytes = 255;

struct DataPacket {
  Header header;
  uint8_t k;          // index of this packet in its cycle
  uint16_t cycle;
};

struct Report {
  uint8_t request;    // profile the ground asks for
  uint16_t cycle;
};

// Both encoders return the packet length, or 0 if `cap` is too small. User data beyond
// payload - 7 bytes is cut off.
size_t encodeData(const DataPacket& m, uint8_t linkId, const void* user, size_t userLen,
                  const Config& c, uint8_t* out, size_t cap);
size_t encodeReport(const Report& m, uint8_t linkId, const Config& c, uint8_t* out, size_t cap);

// False for a wrong length, type, version or link id, or for numbers that cannot exist.
bool decodeData(const uint8_t* in, size_t len, uint8_t linkId, const Config& c, DataPacket& m);
bool decodeReport(const uint8_t* in, size_t len, uint8_t linkId, const Config& c, Report& m);

}  // namespace ldp
#endif
