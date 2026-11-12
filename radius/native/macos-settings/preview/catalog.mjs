// Fake, local-only data for the production controller. No account access.
export function addComponentCatalog(fixture) {
  const action = (key, value) => ({ type: 'preview-preference', key, value })
  const option = (key, label, selected = false, description = '') => ({
    id: label.toLowerCase().replaceAll(' ', '-'), label, selected, description,
    actionPayload: action(key, label),
  })
  const section = label => ({ kind: 'section-header', label })
  const toggle = (id, label, value, description = '', extra = {}) => ({
    id, kind: 'checkbox', label, checkboxValue: value, description,
    actionPayload: action(id, !value), ...extra,
  })
  const pages = [
    ['catalog-appearance', 'Segments', 'circle.lefthalf.filled', [
      { label: 'Theme', segmentControlWidth:224, segmentOptions: ['System', 'Light', 'Dark'].map((x, i) => option('catalog-theme', x, i === 0)) },
      { label: 'Window', menuOptions: [option('window', 'A color', true, 'One color across the window.'), option('window', 'A gradient', false, 'Blend colors together.'), option('window', 'Clear', false, 'Let the desktop show through.')] },
      { label: 'Field', menuOptions: ['Full', 'Compact'].map((x,i) => option('field', x, i === 0)) },
      { label: 'Look', description: 'Customize each profile in Profiles.', kind: 'disclosure', actionPayload: {type:'preview-select-pane', paneId:'profiles'} },
      section('Sidebar'),
      { label: 'Position', segmentOptions: ['Left','Right','Off'].map((x,i) => option('position',x,i === 0)) },
      toggle('sidebar-button','Show sidebar button',false),
      { label: 'Tab icons', menuOptions:['Site icons','Letters','None'].map((x,i)=>option('icons',x,i === 0)) },
      section('Compact rows'),
      toggle('compact-on','Enable extension',true,'',{compact:true}),
      toggle('compact-off','Allow on all sites',false,'',{compact:true}),
      toggle('frequent','Frequent',true,'',{compact:true,leadingIcon:'clock',menuOptions:['This profile','All profiles'].map((x,i)=>option('frequent-source',x,i===0))}),
      toggle('quick-action','Quick action',true,'',{compact:true,shortcutCommandId:'preview.quick-action',shortcutDisplay:'⌘J'}),
    ]],
    ['catalog-controls','Controls','switch.2',[
      toggle('standard','Standard switch',true),
      toggle('description','Descriptive switch',false,'Captions use twelve-point type and wrap to the available width.'),
      toggle('disabled','Unavailable setting',false,'This option is currently unavailable.',{enabled:false}),
      section('Actions'),
      {label:'Neutral button',buttonLabel:'Choose File…',actionPayload:{type:'preview-show-question'}},
      {label:'Primary action',buttonLabel:'Continue',prominent:true,actionPayload:{type:'preview-show-question'}},
      {label:'Disabled action',buttonLabel:'Connect',buttonEnabled:false,actionPayload:{type:'preview-show-question'}},
      section('Input'),
      {id:'name',kind:'input',label:'Name',inputValue:'Personal',placeholder:'Profile name',actionPayload:action('name','Personal')},
      {id:'text-size',kind:'stepper',label:'Text size',inputValue:18,minimum:10,maximum:36,step:1,valueSuffix:' pt',actionPayload:action('text-size',18)},
      {id:'scale',kind:'slider',label:'Line spacing',inputValue:1.6,minimum:1,maximum:3,valuePrecision:2,actionPayload:action('scale',1.6)},
      {kind:'note',label:'These controls edit only this preview fixture. Changes survive a rebuild and can be reset from the Preview menu.'},
      section('Radio choices'),
      ...['Automatic','Manual'].map((label,i)=>({kind:'radio',label,description:i ? 'Choose individual options.' : 'Use recommended options.',selected:i===0,actionPayload:action('radio',label)})),
      section('Text editor'),
      {kind:'editor',label:'Words',inputValue:'Write a reusable snippet here.',actionPayload:action('words','')},
    ]],
    ['catalog-menus','Menus','list.bullet',[
      {label:'Simple menu',menuOptions:['Default','Always','Never'].map((x,i)=>option('simple',x,i === 0))},
      {label:'Captioned choices',menuOptions:[option('captions','Automatic',true,'Follow the system preference.'),option('captions','Manual',false,'Choose the behavior yourself.')]},
      {label:'Searchable choices',menuOptions:['Automatic','Arc','Brave','Chrome','Dia','Edge','Firefox','Orion','Safari','Vivaldi','Zen'].map((x,i)=>option('searchable',x,i === 0))},
      {label:'Sections and disabled choices',menuOptions:[option('sections','Personal',true),{...option('sections','Work'),separatorBefore:true},{...option('sections','Unavailable'),disabled:true}]},
      {label:'Nested menu',menuOptions:[{label:'Open with',children:[option('nested','Default app'),option('nested','Choose another…')]},option('nested','Reveal in Finder')]},
      section('Dialogs'),
      {label:'Centered question card',description:'Text field, neutral cancel, and primary confirmation.',buttonLabel:'Open…',actionPayload:{type:'preview-show-question'}},
      {label:'Profile editor',description:'Uses the actual create-profile dialog.',buttonLabel:'Open…',actionPayload:{type:'preview-create-profile'}},
      {label:'Form sheet',description:'Grouped controls in a native sheet.',buttonLabel:'Open…',actionPayload:{type:'preview-form-sheet'}},
      {label:'Color field',description:'Move color stops and choose swatches.',buttonLabel:'Open…',actionPayload:{type:'preview-color-editor'}},
    ]],
    ['catalog-layouts','Layouts','rectangle.3.group',[
      {kind:'disclosure',label:'Models',description:'Choose models and connect your accounts.',leadingIcon:'cpu',actionPayload:{type:'preview-select-pane',paneId:'chat'}},
      {kind:'disclosure',label:'Profiles',description:'Separate tabs, sign-ins and browsing data.',leadingIcon:'person.crop.rectangle',actionPayload:{type:'preview-select-pane',paneId:'profiles'}},
      section('Information'),
      {label:'Status',value:'Connected'},
      {kind:'note',label:'A group can contain compact rows, two-line rows, disclosures, and wrapping notes. Group spacing and insets come from the shared library.'},
    ], 'Settings components', 'Native controls, groups, and feature introductions.'],
  ]
  for (const [id,label,icon,rows,introTitle,introDescription] of pages) {
    fixture.panes[id] = {id,kind:'rows',label,title:label,toolbarLabel:label,toolbarIcon:icon,rows,introTitle,introDescription}
  }
  fixture.toolbarItems = [...pages.map(([id,label,icon]) => ({id,paneId:id,label,icon})), ...fixture.toolbarItems]
  return fixture
}
