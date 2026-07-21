export default class MsgIndexMap {
  constructor() {this.reset()}


  reset() {
    this.next  = 1
    this.keys  = new Set
    this.index = new Map
  }


  add(key, ref = {}) {
    if (this.keys.has(key))
      throw TypeError(`Message index ${key} already exists`)

    const index = this.next++
    this.index.set(index, [key, ref])
    this.keys.add(key)

    return index
  }


  get(index) {return this.index.get(index)?.[1]}


  del(index) {
    const key = this.index.get(index)?.[0]
    if (!key) throw TypeError(`Index ${index} not found`)
    this.keys.delete(key)
    this.index.delete(index)
  }
}