export class NativeProtocolError extends Error {
  constructor(message, code = "BAD_FRAME") {
    super(message);
    this.name = "NativeProtocolError";
    this.code = code;
  }
}

const MAX_FRAME_LENGTH = 1024 * 1024;

export function encodeNativeMessage(message) {
  const payload = Buffer.from(JSON.stringify(message), "utf8");
  const header = Buffer.alloc(4);
  header.writeUInt32LE(payload.length, 0);
  return Buffer.concat([header, payload]);
}

export function decodeNativeMessages(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const messages = [];
  let offset = 0;

  while (offset < buffer.length) {
    if (buffer.length - offset < 4) {
      throw new NativeProtocolError("Native message frame is missing its length header.");
    }

    const length = buffer.readUInt32LE(offset);
    if (length > MAX_FRAME_LENGTH) {
      throw new NativeProtocolError("Native message frame is too large.", "FRAME_TOO_LARGE");
    }

    const payloadStart = offset + 4;
    const payloadEnd = payloadStart + length;
    if (payloadEnd > buffer.length) {
      throw new NativeProtocolError("Native message frame ended before its payload was complete.");
    }

    try {
      messages.push(JSON.parse(buffer.subarray(payloadStart, payloadEnd).toString("utf8")));
    } catch (error) {
      throw new NativeProtocolError(`Native message payload is not valid JSON: ${error.message}`);
    }

    offset = payloadEnd;
  }

  return messages;
}

export function createHostLogger({ stderr = process.stderr } = {}) {
  function write(level, message, details) {
    const suffix = details === undefined ? "" : ` ${JSON.stringify(details)}`;
    stderr.write(`[selection-translator:${level}] ${message}${suffix}\n`);
  }

  return {
    info(message, details) {
      write("info", message, details);
    },
    error(message, details) {
      write("error", message, details);
    }
  };
}
