import { FileCode2 } from 'lucide-react'

import type { ProjectGitOpenFileExternalApp } from '@shared/project-git/contracts'

import appcodeIcon from '../../../../assets/settings/editor-icons/appcode.svg'
import clionIcon from '../../../../assets/settings/editor-icons/clion.svg'
import cursorIcon from '../../../../assets/settings/editor-icons/cursor.svg'
import datagripIcon from '../../../../assets/settings/editor-icons/datagrip.svg'
import finderIcon from '../../../../assets/settings/editor-icons/finder.png?inline'
import fleetIcon from '../../../../assets/settings/editor-icons/fleet.svg'
import ghosttyIcon from '../../../../assets/settings/editor-icons/ghostty.svg'
import golandIcon from '../../../../assets/settings/editor-icons/goland.svg'
import intellijIcon from '../../../../assets/settings/editor-icons/intellij.svg'
import itermIcon from '../../../../assets/settings/editor-icons/iterm.png?inline'
import phpstormIcon from '../../../../assets/settings/editor-icons/phpstorm.svg'
import pycharmIcon from '../../../../assets/settings/editor-icons/pycharm.svg'
import riderIcon from '../../../../assets/settings/editor-icons/rider.svg'
import rubymineIcon from '../../../../assets/settings/editor-icons/rubymine.svg'
import rustroverIcon from '../../../../assets/settings/editor-icons/rustrover.svg'
import sublimeIcon from '../../../../assets/settings/editor-icons/sublime.svg'
import terminalIcon from '../../../../assets/settings/editor-icons/terminal.png?inline'
import vscodeInsidersIcon from '../../../../assets/settings/editor-icons/vscode-insiders.svg'
import vscodeIcon from '../../../../assets/settings/editor-icons/vscode.svg'
import warpIcon from '../../../../assets/settings/editor-icons/warp.png?inline'
import webstormIcon from '../../../../assets/settings/editor-icons/webstorm.svg'
import windsurfIcon from '../../../../assets/settings/editor-icons/windsurf.svg'
import xcodeIcon from '../../../../assets/settings/editor-icons/xcode.svg'
import zedIcon from '../../../../assets/settings/editor-icons/zed.png?inline'

const EDITOR_ICONS: Partial<Record<ProjectGitOpenFileExternalApp, string>> = {
  appcode: appcodeIcon,
  clion: clionIcon,
  cursor: cursorIcon,
  datagrip: datagripIcon,
  finder: finderIcon,
  fleet: fleetIcon,
  ghostty: ghosttyIcon,
  goland: golandIcon,
  intellij: intellijIcon,
  iterm: itermIcon,
  phpstorm: phpstormIcon,
  pycharm: pycharmIcon,
  rider: riderIcon,
  rubymine: rubymineIcon,
  rustrover: rustroverIcon,
  sublime: sublimeIcon,
  terminal: terminalIcon,
  'vscode-insiders': vscodeInsidersIcon,
  vscode: vscodeIcon,
  warp: warpIcon,
  webstorm: webstormIcon,
  windsurf: windsurfIcon,
  xcode: xcodeIcon,
  zed: zedIcon,
}

export function PreferredEditorIcon({ editor }: { editor: ProjectGitOpenFileExternalApp }) {
  const source = EDITOR_ICONS[editor]
  if (!source) return <FileCode2 aria-hidden="true" size={16} />
  return (
    <span
      aria-hidden="true"
      className="project-settings__editor-icon"
      data-editor={editor}
    >
      <img alt="" src={source} />
    </span>
  )
}
