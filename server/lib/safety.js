// Liveness protection (edge-case spine rule 6).
// One bad row or a thrown parse must never kill the process: a crash rotates
// the tunnel URL and converts a one-round bug into a full-room outage.

/**
 * Install top-level handlers that log and survive instead of exiting.
 * Call once at boot.
 */
export function installCrashGuards(logger = console) {
  process.on('uncaughtException', (err) => {
    logger.error('[uncaughtException] survived:', err);
  });
  process.on('unhandledRejection', (reason) => {
    logger.error('[unhandledRejection] survived:', reason);
  });
}

/**
 * Wrap a socket event handler so a throw is logged and contained, and the
 * offending client gets an explicit error instead of a silent hang.
 */
export function safeHandler(eventName, fn, logger = console) {
  return async (socket, payload, ack) => {
    try {
      await fn(socket, payload, ack);
    } catch (err) {
      logger.error(`[socket:${eventName}] handler error:`, err);
      try {
        if (typeof ack === 'function') ack({ ok: false, error: 'internal_error' });
        socket.emit('error_event', { event: eventName, error: 'internal_error' });
      } catch {
        // never let error reporting itself crash the loop
      }
    }
  };
}
