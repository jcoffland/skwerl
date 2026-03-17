import Formatter from './Formatter.js'


export default class NullFormat extends Formatter {
  format(value) {return value}
  parse(s)      {return s}
  valid()       {return true}
}