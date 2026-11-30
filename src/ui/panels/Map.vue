<!-- Copyright (C) 2026 Joseph Coffland
     SPDX-License-Identifier: GPL-3.0-or-later -->

<script>
import CurvePanel from './Curve.vue'


// A Map's panel IS a Curve's (Joseph, 2026-09-02).
//
// The same shape over the same document, authorable the same four ways, with
// the same undo stack of its own -- because a Map's shape and a Curve's are the
// same object, and the only difference between the two components is what READS
// it: a Curve runs a clock through it, a Map puts the signal through it.
//
// So there is nothing to write here.  The panel's bottom row already draws
// whichever of the controls its component has -- a Map declares no time base,
// no rate and no play mode, so those are simply absent, and its `mix` and
// `bipolar` are what is left (see panels/Curve.vue).
//
// A file rather than a second entry in the registry, because the FILE is the
// declaration: the panel a class gets is the `.vue` named after it, and a class
// with no file takes the generic shape (see panels/index.js).  Its own name and
// icon, so the panel's tab says which component it is showing.
//
// `extends` rather than a spread of the options: a spread would copy the other
// file's identity with them -- its `__hmrId` included, which is one id for two
// components and a dev server that hot-updates only the first.
export default {extends: CurvePanel, name: 'MapPanel', panelIcon: 'fa-exchange'}
</script>
