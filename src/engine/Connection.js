// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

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
  }
}