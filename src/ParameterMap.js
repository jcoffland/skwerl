export default class ParameterMap {
  constructor() {
    this.next   = 1
    this.keys   = {}
    this.values = {}
  }


  add(key, ref) {
    if (this.keys[key] != undefined)
      throw TypeError(`Parameter ${key} already exists`)

    const index        = this.next++
    this.keys[key]     = index
    this.values[index] = ref

    return index
  }


  get(index) {return this.values[index]}


  del(key) {
    if (this.keys[key] == undefined) return false
    delete this.indices[this.keys[key]]
    delete this.keys[key]
    return true
  }
}