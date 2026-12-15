export function emitDrawUpdate(io, eventName, payload) {
  if (!io) return;
  io.to('draw:operators').to('draw:stage').emit(eventName, payload);
}
