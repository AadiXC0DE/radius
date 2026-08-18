#!/usr/bin/env node

const { accessSync, constants } = require('node:fs')
const { resolve } = require('node:path')

const overridePath = process.env.RADIUS_ELECTRON_EXEC_PATH
if (overridePath) {
  const resolvedOverridePath = resolve(overridePath)
  try {
    accessSync(resolvedOverridePath, constants.X_OK)
  } catch {
    console.error(
      `RADIUS_ELECTRON_EXEC_PATH must point to an executable Electron binary: ${resolvedOverridePath}`,
    )
    process.exit(1)
  }
  process.stdout.write(resolvedOverridePath)
  process.exit(0)
}

const electronPath = require('electron')

process.stdout.write(electronPath)
