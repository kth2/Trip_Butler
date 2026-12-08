#!/usr/bin/env bash
set -u
node --version
node --experimental-strip-types scripts/probe.mts
