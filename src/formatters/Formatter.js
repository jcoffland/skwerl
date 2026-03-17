export default class Formatter {
  static numberRe = /(\d+(\.\d+)?)|(\.\d+)/


  format(value) {throw TypeError('format() not implemented')}
  parse(s)      {throw TypeError('parse() not implemented')}
  valid(s)      {throw TypeError('valid() not implemented')}


  strip(s, suffix) {
    s = String(s).trim()

    if (suffix && s.toLowerCase().endsWith(suffix.toLowerCase()))
      return s.substr(0, s.length - suffix.length)

    return s
  }
}