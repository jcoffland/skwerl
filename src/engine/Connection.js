export default {
  create(srcID, srcPort, dstID, dstPort) {
    return {srcID, srcPort, dstID, dstPort}
  },


  valid(con) {return con.srcID && con.srcPort && con.dstID && con.dstPort},


  equals(a, b) {
    return a.srcID == b.srcID && a.srcPort == b.srcPort &&
      a.dstID == b.dstID && a.dstPort == b.dstPort
  },


  connectedTo(con, id) {return con.srcID == id || con.dstID == id},


  toString(con) {
    return `${con.srcID}.${con.srcPort}->${con.dstID}.${con.dstPort}`
  },


  flip(con) {
    [con.srcID,   con.dstID]   = [con.dstID,   con.srcID]
    [con.srcPort, con.dstPort] = [con.dstPort, con.srcPort]
  }
}