"use strict";
// Minimal EventEmitter with the node surface the ported main-process modules
// use (on/once/off/emit/removeListener/listenerCount).

class EventEmitter {
  constructor() {
    this._events = new Map();
  }

  on(event, fn) {
    let list = this._events.get(event);
    if (!list) {
      list = [];
      this._events.set(event, list);
    }
    list.push(fn);
    return this;
  }

  addListener(event, fn) {
    return this.on(event, fn);
  }

  once(event, fn) {
    const wrapper = (...args) => {
      this.off(event, wrapper);
      fn(...args);
    };
    return this.on(event, wrapper);
  }

  off(event, fn) {
    const list = this._events.get(event);
    if (!list) return this;
    const index = list.indexOf(fn);
    if (index >= 0) list.splice(index, 1);
    return this;
  }

  removeListener(event, fn) {
    return this.off(event, fn);
  }

  removeAllListeners(event) {
    if (event === undefined) this._events.clear();
    else this._events.delete(event);
    return this;
  }

  listenerCount(event) {
    const list = this._events.get(event);
    return list ? list.length : 0;
  }

  emit(event, ...args) {
    const list = this._events.get(event);
    if (!list || list.length === 0) return false;
    for (const fn of [...list]) {
      try {
        fn(...args);
      } catch {
        /* a listener must not break the emitter */
      }
    }
    return true;
  }
}

module.exports = { EventEmitter };
module.exports.default = EventEmitter;
