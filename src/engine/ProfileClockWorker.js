// Copyright (C) 2026 Joseph Coffland
// SPDX-License-Identifier: GPL-3.0-or-later

import {runClock} from './ProfileClock.js'

// Never returns: the loop runs until the gate is set, so this worker takes one
// message and nothing after it.
self.onmessage = ({data}) => runClock(data)
