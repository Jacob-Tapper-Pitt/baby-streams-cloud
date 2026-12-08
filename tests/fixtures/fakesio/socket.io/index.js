const ns = () => ({ on() {}, use() {}, to() { return { emit() {} }; }, emit() {}, sockets: new Map(), adapter: { rooms: new Map() }, fetchSockets: async () => [] });
class Server { constructor() { this.engine = { on() {} }; } of() { return ns(); } on() {} use() {} close() {} to() { return { emit() {} }; } }
module.exports = { Server };
