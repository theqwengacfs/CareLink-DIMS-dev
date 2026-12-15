/* ============================================================
   ui.js - Icons, components, navigation model, modal/toast system
   ============================================================ */

const ICONS = {
  home:'M3 10.5 12 3l9 7.5V21H3z', users:'M17 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9.5 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  alert:'M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z',
  clipboard:'M9 2h6a1 1 0 0 1 1 1v2H8V3a1 1 0 0 1 1-1Zm7 3h2a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2m1 8h6m-6 4h4',
  activity:'M22 12h-4l-3 9L9 3l-3 9H2', repeat:'M17 2l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3',
  hospital:'M12 7v6m-3-3h6M4 21V7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14M2 21h20M9 21v-4h6v4',
  route:'M6 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm12-8a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm0 0h-6a4 4 0 0 0-4 4v2',
  receipt:'M6 2h12a1 1 0 0 1 1 1v18l-3-2-2 2-2-2-2 2-2-2-3 2V3a1 1 0 0 1 1-1Zm3 6h6M9 12h6m-6 4h3',
  file:'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Zm0 0v6h6M9 13h6m-6 4h4',
  folder:'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z',
  link:'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1',
  archive:'M21 8v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8M2 3h20v5H2zM10 12h4',
  target:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-4a5 5 0 1 0 0-10 5 5 0 0 0 0 10Zm0-4a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z',
  wallet:'M20 12V8a2 2 0 0 0-2-2H5a2 2 0 0 1 0-4h13v4M2 6v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-4M18 12h4v4h-4a2 2 0 0 1 0-4Z',
  layers:'M12 2 2 7l10 5 10-5-10-5ZM2 12l10 5 10-5M2 17l10 5 10-5',
  package:'M21 8v8l-9 5-9-5V8l9-5 9 5Zm0 0-9 5-9-5m9 5v8', image:'M3 3h18v18H3zM8.5 8.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0ZM21 15l-5-5L5 21',
  shield:'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z', send:'M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z',
  book:'M4 19.5A2.5 2.5 0 0 1 6.5 17H20M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z',
  idcard:'M3 5h18v14H3zM7 10a2 2 0 1 0 0-1 2 2 0 0 0 0 1Zm-1 6h2m1-3h5', calendar:'M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z',
  heart:'M20.8 5.6a5.5 5.5 0 0 0-7.8 0L12 6.6l-1-1a5.5 5.5 0 0 0-7.8 7.8l8.8 8.8 8.8-8.8a5.5 5.5 0 0 0 0-7.8Z',
  car:'M5 17h14M5 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm18 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM3 17V9l2-5h14l2 5v8M3 9h18',
  shieldcheck:'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Zm-3-10 2 2 4-4', history:'M3 3v5h5M3.05 13A9 9 0 1 0 6 5.3L3 8M12 7v5l4 2',
  lock:'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4', userplus:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm10-4v6m-3-3h6',
  key:'M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8Zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3',
  building:'M3 21h18M5 21V5l7-3 7 3v16M9 9h.01M9 13h.01M9 17h.01M15 9h.01M15 13h.01M15 17h.01',
  flow:'M5 3h6v6H5zM13 15h6v6h-6zM8 9v3a3 3 0 0 0 3 3h2M5 12h3',
  upload:'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
  pulse:'M22 12h-4l-3 9L9 3l-3 9H2', database:'M12 8c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3Zm8-3v14c0 1.7-3.6 3-8 3s-8-1.3-8-3V5m16 7c0 1.7-3.6 3-8 3s-8-1.3-8-3',
  settings:'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z',
  chart:'M3 3v18h18M7 15l3-4 3 3 5-7', columns:'M4 20V10M10 20V4M16 20v-7M22 20H2',
  search:'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm10 2-4.3-4.3', bell:'M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
  plus:'M12 5v14M5 12h14', check:'M20 6 9 17l-5-5', x:'M18 6 6 18M6 6l12 12', chevron:'M9 18l6-6-6-6',
  menu:'M3 6h18M3 12h18M3 18h18', logout:'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  download:'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
  filter:'M22 3H2l8 9.5V19l4 2v-8.5L22 3Z', eye:'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8Zm11 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  eyeoff:'M17.9 17.9A10.1 10.1 0 0 1 12 20c-7 0-11-8-11-8a18.5 18.5 0 0 1 5.1-5.9M9.9 4.2A9.1 9.1 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.2 3.2m-6.7-1.1a3 3 0 1 1-4.2-4.2M1 1l22 22',
  sparkles:'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Zm7 9 .9 2.1L22 15l-2.1.9L19 18l-.9-2.1L16 15l2.1-.9L19 12Z',
  info:'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm0-14h.01M11 12h1v5h1', clock:'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm0-16v6l4 2',
  doc:'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Z', refresh:'M21 2v6h-6M3 22v-6h6M3.5 9a9 9 0 0 1 14.9-4.4L21 7M20.5 15a9 9 0 0 1-14.9 4.4L3 17',
  building2:'M3 21h18M6 21V7l6-4 6 4v14M10 9h.01M10 13h.01M10 17h.01M14 9h.01M14 13h.01M14 17h.01',
  bed:'M3 18v-6a2 2 0 0 1 2-2h11a3 3 0 0 1 3 3v5M3 18h18M3 18v2m18-2v2M7 10V7a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v3',
  wifi:'M5 12.5a10 10 0 0 1 14 0M8.5 16a5.5 5.5 0 0 1 7 0M12 20h.01M2 9a15 15 0 0 1 20 0',
  save:'M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2ZM7 3v6h9V3M8 14h8v7H8z',
  user:'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
  home2:'M3 10.5 12 3l9 7.5V21H3z',
  palette:'M12 22a10 10 0 1 1 10-10c0 3-2 4.5-4.5 4.5H15a2 2 0 0 0-1.4 3.4 2 2 0 0 1-1.6 2.1ZM7 12h.01M9.5 7.5h.01M14.5 7.5h.01M17.5 11.5h.01',
  panel:'M3 4h18v16H3zM9 4v16',
  back:'M19 12H5M12 19l-7-7 7-7',
  forward:'M5 12h14M12 5l7 7-7 7',
  prev:'m15 18-6-6 6-6',
  next:'m9 18 6-6-6-6',
  sparkle:'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  sun:'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10Zm0-15v2m0 18v-2M4.2 4.2l1.4 1.4m12.8 12.8 1.4 1.4M2 12h2m18 0h-2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4',
  phone:'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.2a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2Z',
  video:'M23 7l-7 5 7 5V7ZM14 5H3a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2Z',
  mic:'M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3ZM19 11v1a7 7 0 0 1-14 0v-1M12 19v3',

  /* --- The console head, the theme shelf and the workspace cards ---------
     Drawn on the same 24x24 grid, 1.9 stroke, currentColor, so they take the
     ink of whatever they sit in and stay legible in every theme. */
  compass:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM15.5 8.5l-2 5-5 2 2-5 5-2Z',
  sunrise:'M12 3v3m0 12v3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1M3 12h3m12 0h3M5.6 18.4l2.1-2.1m8.6-8.6 2.1-2.1M7 17a5 5 0 0 1 10 0M4 21h16',
  moonstar:'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5ZM17 4l.7 1.8 1.8.7-1.8.7L17 9l-.7-1.8-1.8-.7 1.8-.7L17 4Z',
  leaf:'M4 20c0-8 6-14 16-15 0 10-6 15-13 15H4Zm3-3c2-4 5-6 8-7',
  waves:'M2 8c2.5 0 2.5 2 5 2s2.5-2 5-2 2.5 2 5 2 2.5-2 5-2M2 14c2.5 0 2.5 2 5 2s2.5-2 5-2 2.5 2 5 2 2.5-2 5-2',
  mountain:'M2 20h20M4 20l6-11 4 7 2.5-4L20 20',
  droplet:'M12 3s6 6.5 6 10.5a6 6 0 0 1-12 0C6 9.5 12 3 12 3Z',
  flame:'M12 22a6 6 0 0 0 6-6c0-4-3-6-3-9-3 1.5-4 4-4 6-1-.5-1.5-1.5-2-3-1.5 2-3 4-3 6a6 6 0 0 0 6 6Z',
  seed:'M12 21V11m0 0c0-4 3-7 8-7 0 5-3 8-8 8Zm0 0c0-3-2.5-5-6-5 0 4 2.5 6 6 6',
  anchor:'M12 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Zm0 0v13m-8-6a8 8 0 0 0 16 0M2 15h4m12 0h4',
  scale:'M12 4v16M6 20h12M4 8h16M7 8l-3 6h6L7 8Zm10 0-3 6h6l-3-6Z',
  handshake:'M4 12l3-3 5 5-2 2-2-2m12-4-3-3-4 4m-2 6 3 3 6-6M2 10l4-4 6 6',
  badge:'M12 3l2.4 1.6 2.8-.3 1 2.6 2.4 1.5-.8 2.7.8 2.7-2.4 1.5-1 2.6-2.8-.3L12 21l-2.4-1.6-2.8.3-1-2.6L3.4 15l.8-2.7-.8-2.7 2.4-1.5 1-2.6 2.8.3L12 3Zm-2.5 9 2 2 4-4',
  stethoscope:'M6 3v6a4 4 0 0 0 8 0V3M4 3h4M12 3h4M10 17v1a4 4 0 0 0 8 0v-2M18 12a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z',
  pill:'M10.5 3.5a5 5 0 0 1 7 7l-7 7a5 5 0 0 1-7-7l7-7ZM7 7l7 7',
  syringe:'M14 4l6 6M17 7l-9 9-4 1 1-4 9-9M11 13l3 3M4 21l3-3',
  dumbbell:'M3 9v6M6 7v10M18 7v10M21 9v6M6 12h12',
  apple:'M12 8c2-3 6-3 7 1 1 4-2 11-7 11S5 13 6 9c1-4 4-4 6-1Zm0 0V6c0-1.5 1-2.5 2.5-2.5',
  bedpan:'M4 12h16v3a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5v-3Zm3 0V7a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v5',
  ambulance:'M3 17V8a1 1 0 0 1 1-1h9v10M13 10h4l4 4v3h-2M3 17h2m4 0h4m0 0h4m-1 0h1M7 17a2 2 0 1 0 4 0 2 2 0 0 0-4 0Zm9 0a2 2 0 1 0 4 0 2 2 0 0 0-4 0ZM7 11h4m-2-2v4',
  siren:'M6 18v-5a6 6 0 0 1 12 0v5M4 18h16M4 21h16M12 4V2M5 6 3.5 4.5M19 6l1.5-1.5',
  chartBar:'M4 20V10m5 10V4m5 16v-7m5 7V7',
  chartPie:'M12 12V3a9 9 0 1 0 9 9h-9Z',
  trend:'M3 17l6-6 4 4 8-8M15 7h6v6',
  calendar:'M7 3v4m10-4v4M3 9h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm2 8h2m4 0h2m-8 4h2m4 0h2',
  clock:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13v5l3 2',
  pin:'M12 21s7-6.5 7-11a7 7 0 1 0-14 0c0 4.5 7 11 7 11Zm0-8.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  grid:'M4 4h6v6H4V4Zm10 0h6v6h-6V4ZM4 14h6v6H4v-6Zm10 0h6v6h-6v-6Z',
  list:'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01',
  filter2:'M3 5h18l-7 8v6l-4 2v-8L3 5Z',
  bell2:'M18 9a6 6 0 1 0-12 0c0 5-2 6-2 6h16s-2-1-2-6M10.5 20a2 2 0 0 0 3 0',
  quote:'M9 7H5a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h3v1a3 3 0 0 1-3 3M20 7h-4a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h3v1a3 3 0 0 1-3 3',
  star:'M12 3.5l2.6 5.4 5.9.8-4.3 4.2 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.2 5.9-.8L12 3.5Z',
  spark2:'M12 3v4m0 10v4M3 12h4m10 0h4M6 6l2.5 2.5m7 7L18 18M18 6l-2.5 2.5m-7 7L6 18',
  tree:'M12 3l5 7h-3l4 6H6l4-6H7l5-7Zm0 16v3',
  shield2:'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3Zm-3 9 2.2 2.2L15.5 10',
  book2:'M4 4h6a3 3 0 0 1 3 3v13a3 3 0 0 0-3-3H4V4Zm16 0h-6a3 3 0 0 0-3 3v13a3 3 0 0 1 3-3h6V4Z',
  link2:'M9 15l6-6M8 12l-2 2a3.5 3.5 0 0 0 5 5l2-2M16 12l2-2a3.5 3.5 0 0 0-5-5l-2 2',
  msg2:'M4 5h16v11H9l-5 4V5Z',
  wifi2:'M4 9a12 12 0 0 1 16 0M7 12.5a8 8 0 0 1 10 0M10 16a4 4 0 0 1 4 0M12 20h.01',
  sync2:'M20 11a8 8 0 0 0-14-5M4 13a8 8 0 0 0 14 5M6 3v3h3M18 21v-3h-3',
  target2:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-4.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9ZM12 12h.01',
  /* Named by screens before the glyph existed. An unknown name silently draws
     the 'info' dot, so a missing entry is a wrong picture rather than an error.
     'arrow-right' and 'arrowright' are both spelled in the source; the second
     keeps its own key so neither call site has to change to keep the same
     picture. Names are matched case-sensitively, as ICONS lookup is. */
  'arrow-right':'M5 12h14M13 6l6 6-6 6',
  arrowright:'M5 12h14M13 6l6 6-6 6',
  edit:'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z',
  globe:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM3 12h18M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18',
  laptop:'M4 5h16v11H4zM2 19h20l-1.5-3H3.5Z',
  play:'M7 4l13 8-13 8Z',
  printer:'M6 9V3h12v6M6 18H4v-7h16v7h-2M6 14h12v7H6z'
};
function ic(name, size=18, cls=''){
  const p = ICONS[name]||ICONS.info;
  return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${p}"/></svg>`;
}

/* ---------------- Navigation model ---------------- */
function navModel(user){
  const has = c => RBAC.can(user,c).ok;
  const role = roleObj(user.roleId) || {};
  const isExternal = Boolean(role.external);
  const nonFieldRoles = ['mediahead','pr','finance','procurement','hr','welfare','vehicle','auditor','it','gov.partner','president'];
  const isFieldOrClinical = has('patient.list') && !nonFieldRoles.includes(user.roleId);
  const s = isFieldOrClinical ? repo.stats(user) : { pipeline:0, openConcerns:0, active:0 };
  const isStaffOps = has('hr.view') || has('welfare.view') || has('delegation.manage');
  const isAssuranceOps = has('audit.view') || has('system.audit') || has('indicator.manage') || has('dq.manage');
  const isSystemAdmin = has('user.view') || has('system.health') || has('user.approve') || has('system.config');
  const showDualCheck = typeof DUALCHECK !== 'undefined' && DUALCHECK.canAccess(user);
  const canMsg = has('message.use') && !((role.scope||{}).readOnly);
  const canSeeVisits = isFieldOrClinical && (has('visit.view')||has('visit.create')||has('patient.view.clinical')||['countyadmin','assistant','director','program.admin','depthead','me'].includes(user.roleId));
  const canSeePdca = isFieldOrClinical && (has('pdca.create')||has('pdca.review')||['countyadmin','assistant','director','program.admin','depthead','me'].includes(user.roleId));
  const canSeeBmi = isFieldOrClinical && (has('patient.view.clinical')||has('visit.create')||has('hosp.visit.record')||['coordinator','countyadmin','assistant','depthead','director','program.admin'].includes(user.roleId));
  const groups = [
    { label:'Overview', items:[
      { id:'home', label:'Console home', icon:'home', show:true },
      { id:'smartflow', label:'Smart workflow & QA', icon:'sparkles', show:true },
      { id:'monday', label:'Monday meeting', icon:'users', show:has('monday.meeting') },
      { id:'attention', label:'Requiring attention', icon:'alert', show:isFieldOrClinical && user.roleId!=='me' && user.roleId!=='chief', count:s.openConcerns, tone:'crit' },
      { id:'dualcheck', label:'Admin / Intl Co-Work Lock', icon:'shield', show:showDualCheck },
      { id:'messages', label:'Messages & chat', icon:'send', show:canMsg },
      { id:'mail', label:'Inbox & mail', icon:'send', show:canMsg },
      { id:'drafts', label:'Workspace drafts', icon:'file', show:!((role.scope||{}).readOnly), count:typeof WORKSPACE_DRAFTS!=='undefined'?WORKSPACE_DRAFTS.countFor(user):0 },
      { id:'calendar', label:'Calendar', icon:'calendar', show:true },
      { id:'leave', label:'Leave & off-days', icon:'calendar', show:!isStaffOps && !isExternal },
      { id:'handover', label:'Delegation & handover', icon:'key', show:has('handover.use') && !isStaffOps && !isExternal },
      { id:'workplans', label:'Monthly work plans', icon:'clipboard', show:!isStaffOps && !isExternal && user.roleId!=='president' },
      { id:'settings', label:'Settings', icon:'settings', show:!isSystemAdmin }
    ]},
    { label:'Patients & field', show:isFieldOrClinical, items:[
      { id:'patients', label:'Patient register', icon:'users', show:isFieldOrClinical },
      { id:'pipeline', label:'Assessment pipeline', icon:'clipboard', show:has('patient.digitise'), count:s.pipeline },
      { id:'hardcopy', label:'Hard-copy intake & scans', icon:'upload', show:has('hardcopy.intake') },
      { id:'waiting', label:'Waiting list', icon:'clock', show:isFieldOrClinical&&has('waiting.view') },
      { id:'visits', label:'Visits & progress', icon:'activity', show:canSeeVisits },
      { id:'bmiboard', label:'BMI nutritional status', icon:'pulse', show:canSeeBmi },
      { id:'schedule', label:'Visit planning', icon:'route', show:has('visit.create')||has('pdca.create') },
      { id:'visitplan', label:'Visit order learner', icon:'sparkles', show:has('visit.create')||has('pdca.create') },
      { id:'forms', label:'Paper forms', icon:'clipboard', show:isFieldOrClinical&&has('form.view') },
      { id:'pdca', label:'PDCA follow-up', icon:'repeat', show:canSeePdca },
      { id:'households', label:'Households & care chains', icon:'users', show:isFieldOrClinical&&has('household.view') },
      { id:'repeat', label:'Returning patient check', icon:'search', show:has('pmi.check') && user.roleId!=='ccc.clinician' },
      { id:'programdays', label:'Programme days', icon:'clock', show:isFieldOrClinical }
    ]},
    { label:'Partner & referral', show:has('ccc.desk')||has('gov.oversight')||(isExternal&&has('pmi.check')), items:[
      { id:'masterreferrals', label:'Master Referral reports', icon:'file', show:has('ccc.desk')&&['mcm','assistant','countyadmin','liaison','nurse','ccc.clinician'].includes(user.roleId) },
      { id:'cccdesk', label:'CCC / PSC referral desk', icon:'hospital', show:has('ccc.desk') },
      { id:'repeat', label:'Returning patient check', icon:'search', show:user.roleId==='ccc.clinician' && has('pmi.check') },
      { id:'govdashboard', label:'Government partnership', icon:'building2', show:has('gov.oversight') }
    ]},
    { label:'Ministry & teams', show:has('team.view'), items:[
      { id:'teams', label:'Ministry teams & visit days', icon:'route', show:has('team.view') }
    ]},
    { label:'Clinical & pharmacy', show:has('clinical.mcm')||has('pharmacy.view')||has('careplan.view')||has('intl.medical'), items:[
      { id:'clinicalmcm', label:'Case manager & clinical', icon:'activity', show:has('clinical.mcm') },
      { id:'intlmedical', label:'120+ day PDCA & intl review', icon:'pulse', show:has('intl.medical') },
      { id:'pharmacy', label:'Pharmacy', icon:'package', show:has('pharmacy.view') },
      { id:'tbcare', label:'TB dispensing control', icon:'shieldcheck', show:has('tb.view') },
      { id:'careplans', label:'Care plans', icon:'clipboard', show:has('careplan.view') },
      { id:'reviewqueue', label:'Clinical review queue', icon:'clipboard', show:has('pdca.review')||has('clinical.mcm')||has('intl.medical')||has('pdca.create') }
    ]},
    { label:'Hospital operations', show:has('hosp.request.create')||has('hosp.request.review')||has('hosp.request.assign')||has('hosp.visit.record')||has('hosp.receipt.review'), items:[
      { id:'requests', label:'Hospital requests', icon:'hospital' },
      { id:'liaison', label:'Focal person assignments', icon:'route', show:has('hosp.visit.record') },
      { id:'appointments', label:'Clinic appointments (TCA)', icon:'calendar', show:has('hosp.request.create')||has('hosp.request.review')||has('hosp.visit.record')||has('hosp.request.assign')||has('patient.list') },
      { id:'recon', label:'Receipt reconciliation', icon:'receipt', show:has('hosp.receipt.review') },
      { id:'urgent', label:'Urgent cases vs budget', icon:'alert', show:has('urgent.view')&&(has('hosp.request.create')||has('hosp.request.review')||has('hosp.request.assign')||has('hosp.visit.record')||has('hosp.receipt.review')||has('finance.view')||has('procurement.view')||has('audit.view')) }
    ]},
    { label:'Care centre', show:has('care.view'), items:[
      { id:'care', label:'Occupancy & handover', icon:'bed' },
      { id:'care-incidents', label:'Safeguarding register', icon:'shield', show:has('care.incident') }
    ]},
    { label:'Reporting', items:[
      { id:'reports', label:'Report centre', icon:'file', show:has('report.patient_days')||has('report.patient_figures')||has('report.expenditure')||has('report.executive')||has('report.departmental') },
      { id:'referral', label:'Master Referral Document', icon:'link', show:has('report.referral') },
      { id:'archive', label:'Report archive', icon:'archive', show:has('report.patient_days')||has('report.patient_figures')||has('report.expenditure')||has('report.referral')||has('report.executive') },
      { id:'targets', label:'Targets & baselines', icon:'target',
        show:has('report.targets.view')||has('report.targets.manage')||(typeof ACCESS!=='undefined' && ACCESS.targetLevels(user).length>0) },
      { id:'conditions', label:'Condition register', icon:'clipboard', show:has('condition.aggregate')||has('condition.sensitive') },
      { id:'donor', label:'Donor summary', icon:'heart', show:has('report.executive')||has('report.patient_figures')||has('media.publish') },
      { id:'analytics', label:'Pivot tables & maps', icon:'chart', show:has('report.patient_days')||has('report.patient_figures')||has('report.executive')||has('report.departmental') },
      { id:'performance', label:'Performance index: where work waits', icon:'chart', show:has('report.executive')||has('report.departmental')||has('clinical.mcm')||has('cost.view') }
    ]},
    { label:'Finance & procurement', show:has('finance.view')||has('procurement.view')||has('admin.ops'), items:[
      { id:'adminops', label:'Admin ops & 9th statutory', icon:'calendar', show:has('admin.ops')||has('finance.view') },
      { id:'finance', label:'Expenditure', icon:'wallet', show:has('finance.view') },
      { id:'costing', label:'Cost per patient', icon:'receipt', show:has('cost.view') },
      { id:'budget', label:'Budget lines', icon:'layers', show:has('finance.budget.manage') },
      { id:'procurement', label:'Procurement', icon:'package', show:has('procurement.view') },
      { id:'foodbudget', label:'Projected food & hygiene budget', icon:'clipboard', show:has('procurement.view')||has('finance.view') },
      { id:'foodprotocol', label:'Monday Procurement Protocol', icon:'package', show:has('procurement.view')||has('finance.view') }
    ]},
    { label:'Media & governance', show:has('media.view')||has('pr.view'), items:[
      { id:'media', label:'Media library', icon:'image', show:has('media.view') },
      { id:'studio', label:'Media studio', icon:'send', show:has('media.view') },
      { id:'consent', label:'Consent register', icon:'shield', show:has('media.consent.manage') },
      { id:'publish', label:'Publication queue', icon:'send', show:has('media.publish') },
      { id:'policy', label:'Policy & knowledge', icon:'book', show:has('media.view') },
      { id:'pr', label:'Public relations', icon:'send', show:has('pr.view') }
    ]},
    { label:'People', show:isStaffOps, items:[
      { id:'staff', label:'Staff register', icon:'idcard', show:has('hr.view') },
      { id:'leave', label:'Leave & off-days', icon:'calendar', show:isStaffOps },
      { id:'handover', label:'Delegation & handover', icon:'key', show:isStaffOps && has('handover.use') },
      { id:'workplans', label:'Monthly work plans', icon:'clipboard', show:isStaffOps && user.roleId!=='president' },
      { id:'welfare', label:'Staff welfare', icon:'heart', show:has('welfare.view') },
      { id:'delegation', label:'Delegation', icon:'key', show:has('delegation.manage') }
    ]},
    { label:'Fleet & transport', show:has('vehicle.view'), items:[
      { id:'vehicles', label:'Vehicle register', icon:'car' },
      { id:'trips', label:'Trips & fuel', icon:'route' }
    ]},
    { label:'Assurance', show:isAssuranceOps, items:[
      { id:'audit', label:'Audit findings', icon:'shieldcheck', show:has('audit.view') },
      { id:'history', label:'Audit trail', icon:'history', show:has('system.audit') },
      { id:'security', label:'Security self-test', icon:'lock', show:has('audit.view')||has('system.audit') },
      { id:'accessaudit', label:'Access & authority audit', icon:'shield', show:has('audit.view')||has('role.manage')||has('system.config')||has('user.approve') },
      { id:'mergejournal', label:'Merge journal', icon:'layers', show:has('system.audit')||has('audit.view') },
      { id:'quality', label:'Data quality', icon:'check', show:has('patient.list')&&(has('dq.manage')||has('audit.view')||has('indicator.manage')) },
      { id:'indicators', label:'Data elements & indicators', icon:'chart',
        show:has('indicator.manage')||(has('audit.view')&&(has('report.patient_figures')||has('report.departmental')||has('report.executive'))) },
      { id:'interop', label:'KHIS, DHIS2 & APIs', icon:'flow',
        show:has('system.config')||has('indicator.manage') }
    ]},
    { label:'System', show:isSystemAdmin||has('dev.console')||['director','chief','program.admin','program.assistant'].includes(user.roleId), items:[
      { id:'devconsole', label:'Development console', icon:'flow', show:has('dev.console') },
      { id:'devices', label:'Devices', icon:'shield', show:user.roleId==='chief' },
      { id:'staffaccounts', label:'Staff credential export', icon:'key', show:user.roleId==='chief' },
      { id:'users', label:'Users & accounts', icon:'userplus', show:has('user.view') },
      { id:'roles', label:'Roles & permissions', icon:'key', show:has('role.manage')||has('user.approve') },
      { id:'governance', label:'Credentials & recovery', icon:'lock', show:has('user.approve')||has('system.config')||['director','chief','program.admin','program.assistant'].includes(user.roleId) },
      { id:'org', label:'Organisation', icon:'building', show:has('org.manage') },
      { id:'registry', label:'Organisational registry', icon:'building2', show:has('org.manage')||has('user.view') },
      { id:'workflows', label:'Workflow config', icon:'flow', show:has('system.config') },
      { id:'import', label:'Master data import', icon:'upload', show:has('system.import') },
      { id:'mastermap', label:'Master registry mapping', icon:'columns', show:has('system.import') },
      { id:'masteranalysis', label:'Master workbook analysis', icon:'chart', show:has('system.import')||has('report.patient_figures')||has('report.executive')||has('audit.view') },
      { id:'health', label:'System health', icon:'pulse', show:has('system.health')||has('system.audit') },
      { id:'visualaudit', label:'Visual & accessibility audit', icon:'eye', show:has('system.config')||has('system.health') },
      { id:'backup', label:'Backup & restore', icon:'database', show:has('system.backup')||has('system.audit') },
      { id:'settings', label:'Settings', icon:'settings', show:isSystemAdmin }
    ]},
    { label:'Leadership', show:has('report.executive')||has('exec.agenda'), items:[
      { id:'executive', label:'Executive summary', icon:'chart', show:has('report.executive') },
      { id:'compare', label:'County comparison', icon:'columns', show:has('report.executive') },
      { id:'boardworkspace', label:'Board & International Oversight', icon:'users', show:typeof BOARD_ROLE_IDS!=='undefined'&&BOARD_ROLE_IDS.includes(user.roleId) },
      { id:'execconsole', label:'Executive console', icon:'archive', show:has('exec.agenda') }
    ]},
    { label:'Department life', show:has('library.read')||has('credit.view')||has('inventory.view')||has('intern.view')||has('ohs.view')||has('presence.view')||has('weather.view')||(typeof EQUIPMENT_LOANS_UI!=='undefined' && EQUIPMENT_LOANS_UI.eligible(user)), items:[
      { id:'equipmentloans', label:'Office equipment loans', icon:'package', show:typeof EQUIPMENT_LOANS_UI!=='undefined' && EQUIPMENT_LOANS_UI.eligible(user) },
      { id:'library', label:'Department library', icon:'book', show:has('library.read') },
      { id:'recognition', label:'C-DIMS coins', icon:'sparkles', show:has('credit.view') },
      { id:'evaluation', label:'Staff evaluation', icon:'target', show:has('credit.manage')||has('hr.view')||has('report.executive') },
      { id:'inventory', label:'Office equipment', icon:'package', show:has('inventory.view')||has('inventory.manage') },
      { id:'interns', label:'Students & interns', icon:'users', show:has('intern.view')||has('intern.manage') },
      { id:'ohs', label:'Safety register', icon:'shield', show:has('ohs.view')||has('ohs.manage') },
      { id:'presence', label:'Who is online', icon:'wifi', show:has('presence.view') },
      { id:'weather', label:'Weather board', icon:'sun', show:has('weather.view') }
    ]}
  ];
  /* Explicit per-account capability grants or active time-bound delegations
     always unlock their corresponding view immediately, even if hidden from
     that role's standard console scope. */
  const explicitCaps = new Set(Array.isArray(user && user.permOverrides && user.permOverrides.grant) ? user.permOverrides.grant : []);
  try{
    const now = Date.now();
    ((typeof DB!=='undefined' && DB.db && DB.db.delegations) || []).forEach(d=>{
      if(d && user && d.delegateId===user.id && d.status==='active' && (!d.from || Date.parse(d.from)<=now) && (!d.to || Date.parse(d.to)>=now)){
        (d.caps||[]).forEach(c=>explicitCaps.add(c));
      }
    });
  }catch(e){}
  const VIEW_EXPLICIT_CAPS = {
    patients:['patient.list'], pipeline:['patient.digitise'], hardcopy:['hardcopy.intake'], waiting:['waiting.view'],
    visits:['visit.view','visit.create'], bmiboard:['patient.view.clinical','visit.create'], schedule:['visit.create','pdca.create'],
    visitplan:['visit.create','pdca.create'], forms:['form.view'], pdca:['pdca.create','pdca.review'],
    households:['household.view'], repeat:['pmi.check'], cccdesk:['ccc.desk'], govdashboard:['gov.oversight'],
    teams:['team.view'], clinicalmcm:['clinical.mcm'], intlmedical:['intl.medical'], pharmacy:['pharmacy.view'],
    tbcare:['tb.view'], careplans:['careplan.view'], reviewqueue:['pdca.review','clinical.mcm','pdca.create'], mail:['message.use'], performance:['report.executive','report.departmental','clinical.mcm','cost.view'], requests:['hosp.request.create','hosp.request.review'],
    liaison:['hosp.visit.record'], recon:['hosp.receipt.review'], appointments:['hosp.request.create','hosp.request.review','hosp.visit.record','patient.list'], urgent:['urgent.view'], care:['care.view'],
    'care-incidents':['care.incident'], reports:['report.patient_days','report.patient_figures','report.expenditure','report.executive','report.departmental'],
    referral:['report.referral'], archive:['report.executive','report.patient_figures'], targets:['report.targets.view','report.targets.manage'],
    conditions:['condition.aggregate','condition.sensitive'], donor:['report.executive','media.publish'], analytics:['report.patient_figures','report.executive'],
    adminops:['admin.ops','finance.view'], finance:['finance.view'], costing:['cost.view'], budget:['finance.budget.manage'],
    procurement:['procurement.view'], foodbudget:['procurement.view','finance.view'], foodprotocol:['procurement.view','finance.view'], media:['media.view'], studio:['media.view'],
    consent:['media.consent.manage'], publish:['media.publish'], policy:['media.view'], pr:['pr.view'],
    staff:['hr.view'], welfare:['welfare.view'], delegation:['delegation.manage'], vehicles:['vehicle.view'], trips:['vehicle.view'],
    audit:['audit.view'], history:['system.audit'], security:['audit.view','system.audit'], accessaudit:['audit.view','role.manage'],
    mergejournal:['system.audit','audit.view'], quality:['dq.manage','audit.view'], indicators:['indicator.manage'], interop:['system.config','indicator.manage'],
    devconsole:['dev.console'], users:['user.view'], roles:['role.manage','user.approve'], governance:['user.approve','system.config'],
    org:['org.manage'], registry:['org.manage','user.view'], workflows:['system.config'], import:['system.import'],
    mastermap:['system.import'], masteranalysis:['system.import'], health:['system.health'], visualaudit:['system.config','system.health'],
    backup:['system.backup'], executive:['report.executive'], compare:['report.executive'], execconsole:['exec.agenda']
  };
  const ROLE_NAV_EXCLUDE = {
    director:   new Set(['attention','hardcopy','waiting','visits','schedule','visitplan','forms','households','repeat','cccdesk','teams','clinicalmcm','pharmacy','tbcare','careplans','care','security','mergejournal','masteranalysis']),
    president:  new Set(['attention','hardcopy','waiting','visits','schedule','visitplan','forms','households','repeat','cccdesk','teams','clinicalmcm','pharmacy','tbcare','careplans','care','security','mergejournal','masteranalysis']),
    'program.admin': new Set(['hardcopy','waiting','schedule','visitplan','forms','households','repeat','cccdesk','pharmacy','tbcare','careplans','security','mergejournal']),
    'program.assistant': new Set(['pharmacy','tbcare','clinicalmcm','cccdesk','security','mergejournal']),
    /* The Chief administers the platform, not the clinical, programme,
       finance or HR desks. Keep system configuration, import, assurance and
       personal collaboration visible; exceptional explicit grants still work. */
    chief:      new Set(['patients','pipeline','attention','hardcopy','waiting','visits','bmiboard','schedule','visitplan','forms','pdca','households','repeat','programdays','cccdesk','govdashboard','teams','clinicalmcm','intlmedical','pharmacy','tbcare','careplans','requests','liaison','recon','urgent','care','care-incidents','reports','referral','archive','targets','conditions','donor','analytics','adminops','finance','costing','budget','procurement','foodbudget','foodprotocol','staff','welfare','delegation','vehicles','trips','executive','compare','execconsole','evaluation','inventory','interns','ohs']),
    caregiver:  new Set(['tbcare','urgent','costing','analytics','waiting']),
    chw:        new Set(['tbcare','urgent','costing','analytics','waiting','pharmacy']),
    coordinator:new Set(['tbcare','costing','pharmacy']),
    mcm:        new Set(['hardcopy','users','registry','costing']),
    depthead:   new Set(['hardcopy','users','registry','costing','cccdesk']),
    nurse:      new Set(['hardcopy','cccdesk','costing','analytics']),
    liaison:    new Set(['tbcare','costing','analytics','cccdesk','hardcopy','forms']),
    assistant:  new Set(['tbcare','pharmacy','clinicalmcm','teams','costing','cccdesk']),
    countyadmin:new Set(['pharmacy','tbcare','careplans','mergejournal','security']),
    finance:    new Set(['tbcare','teams']),
    procurement:new Set(['tbcare','teams','costing']),
    hr:         new Set(['teams','care']),
    welfare:    new Set(['teams','care','registry']),
    mediahead:  new Set(['govdashboard','teams','history','security','mergejournal','health','backup']),
    pr:         new Set(['govdashboard','teams','history','security','mergejournal','health','backup']),
    auditor:    new Set(['teams']),
    me:         new Set(['hardcopy','forms','schedule','visitplan','tbcare','pharmacy','cccdesk']),
    intldata:   new Set(['hardcopy','forms','schedule','visitplan','tbcare','pharmacy','cccdesk']),
    'intl.medical': new Set(['hardcopy','forms','schedule','visitplan','costing','cccdesk']),
    vehicle:    new Set(['teams']),
    it:         new Set(['teams','costing','donor']),
    homestay:   new Set(['cccdesk','tbcare','costing','analytics','teams'])
  };
  const roleExcl = user && ROLE_NAV_EXCLUDE[user.roleId] ? ROLE_NAV_EXCLUDE[user.roleId] : null;
  const isAllowedForRoleScope = (itemId) => {
    /* Board roles are limited to oversight surfaces: their landing page and the
       oversight workspace. Nothing else. Pages that RBAC would let these
       accounts open - the Calendar and the Smart-workflow review among them -
       are deliberately not offered, so they must not be listed here to satisfy
       a check. The suite exempts board roles from every "every role gets X"
       rule rather than the rule being widened to cover them. */
    if(BOARD_ROLE_IDS.includes(user.roleId))return ['home','boardworkspace','settings'].includes(itemId);
    if(!roleExcl || !roleExcl.has(itemId)) return true;
    const unlockCaps = VIEW_EXPLICIT_CAPS[itemId] || [];
    return unlockCaps.some(c => explicitCaps.has(c) && has(c));
  };
  return groups
    .map(g=>({
      ...g,
      displayLabel: (typeof ROLE_CTX!=='undefined' && ROLE_CTX.groupLabel) ? ROLE_CTX.groupLabel(user, g.label) : g.label,
      items:g.items
        .filter(i=> (i.show!==undefined? i.show : g.show)!==false && isAllowedForRoleScope(i.id))
        .map(i=>({
          ...i,
          label: (typeof ROLE_CTX!=='undefined' && ROLE_CTX.navLabel)? ROLE_CTX.navLabel(user, i.id, i.label) : i.label
        }))
    }))
    .filter(g=>g.items.length);
}

/* ---------------- Clean Utility Dropdown Menu ---------------- */
function utilMenu(label, items=[], opts={}){
  const valid = (items||[]).filter(Boolean);
  if(!valid.length) return '';
  const btnCls = opts.primary ? 'btn-primary' : (opts.soft ? 'btn-soft' : 'btn-ghost');
  const szCls = opts.xs ? 'btn-xs' : 'btn-sm';
  return `<details class="cl-util-menu no-print ${opts.align==='left'?'align-l':''}">
    <summary class="btn ${szCls} ${btnCls} cl-util-trig" aria-haspopup="menu">
      ${opts.icon ? ic(opts.icon, opts.xs?12:14) : ''}<span>${esc(label)}</span><span class="cl-util-caret" aria-hidden="true">&#9662;</span>
    </summary>
    <div class="cl-util-pop" role="menu">
      ${opts.heading ? `<div class="cl-util-hd">${esc(opts.heading)}</div>` : ''}
      ${valid.map(it => it.divider ? `<div class="cl-util-div"></div>` : `<button type="button" class="cl-util-item ${it.danger?'danger':''}" role="menuitem" ${it.act?`data-act="${esc(it.act)}"`:''} ${it.v?`data-v="${esc(it.v)}"`:''} ${it.attrs||''}>
        ${it.icon ? ic(it.icon, 14) : ''}<span class="cl-util-lbl">${esc(it.label)}</span>${it.meta ? `<small class="cl-util-meta">${esc(it.meta)}</small>` : ''}
      </button>`).join('')}
    </div>
  </details>`;
}

/* ---------------- Small components ---------------- */
const badge = (txt, cls='b-neutral', dot=true)=>`<span class="badge ${cls}${dot?'':' nodot'}">${esc(txt)}</span>`;
const statusBadge = (kind, st)=>{ const c=WORKFLOW[kind]?.badge[st]||'b-neutral'; return badge(WORKFLOW[kind]?.labels[st]||titleCase(st), c); };
const pBadge = st => statusBadge('patient', st);
const rBadge = st => statusBadge('request', st);

function kpi(label, value, detail, tone='', icon=''){
  return `<div class="kpi ${tone}"><div class="k">${icon?ic(icon,13):''}${esc(label)}</div><div class="v">${value}</div>${detail?`<div class="d">${detail}</div>`:''}</div>`;
}
function card(title, body, opts={}){
  return `<section class="card ${opts.cls||''}">
    ${title?`<div class="card-h"><div><h3>${title}</h3>${opts.sub?`<div class="sub">${opts.sub}</div>`:''}</div>${opts.actions?`<div class="r">${opts.actions}</div>`:''}</div>`:''}
    <div class="card-b ${opts.tight?'tight':''}">${body}</div>
    ${opts.foot?`<div class="card-f">${opts.foot}</div>`:''}
  </section>`;
}
function pageHead(title, sub, actions=''){
  return `<div class="spread page-head" style="margin-bottom:18px;align-items:flex-start;flex-wrap:wrap;gap:12px">
    <div class="page-head-copy" style="min-width:220px;flex:1 1 280px"><h2 class="ws-fixed-title">${esc(title)}</h2><div class="muted small ws-fixed-sub" style="margin-top:4px">${sub}</div></div>
    ${actions?`<div class="row page-head-actions" style="flex-wrap:wrap;gap:8px">${actions}</div>`:''}</div>`;
}
function emptyState(title, msg, icon='info', action=''){
  return `<div class="empty"><div class="ico">${ic(icon,24)}</div><h4>${esc(title)}</h4><p>${msg}</p>${action}</div>`;
}
/* ---------- A4: small counts are withheld, and the withholding is stated ----
   The condition register has banded counts 1-4 since it was written, per row,
   in one report. Every other count in the estate - printed documents, the
   Monday page, home visits by caregiver - printed the bare figure. A count of
   three people is not an aggregate; beside a village, a caregiver or a
   condition it identifies them, and two counts published a release apart are
   subtracted to recover a third that was withheld.

   The rule lives here, in the one builder that draws a table on a screen and
   on a printed document alike, because a rule applied by argument is a rule
   applied where somebody remembered. It is opt-out only for money: a cost is
   not a person. */
const SMALL_COUNT_MIN = 5;
const COUNT_UNIT = /\b(patients?|children|child|people|persons?|households?|caregivers?|families|family|orphans?|widows?|deceased|clients?|beneficiaries|members|individuals|adults|minors|girls|boys|women|men|mothers?|fathers?|visits?|cases?|records?|referrals?|requests?|sessions|beds|nets|bags|entries)\b/i;
const NON_PERSON_UNIT = /\b(kes|ksh|usd|eur|%|percent|shillings?|budget|cost|spent|paid|committed|remaining|amount|value|score|rate|days?|weeks?|months?|years?|hours?)\b/i;
const NUMERIC_COL = /^-?\d[\d,]*(\.\d+)?%?$/;
function isPersonCount(row, col, headers){
  if(!col) return false;
  if(/^(period|year|month|day|days|week|no|no\.|number|#|date|code|id|ref)$/i.test(String(col.key||''))) return false;
  const head = String(col.label||'') + ' ' + String(col.group||'');
  if(NUMERIC_COL.test(head.trim())) return false;         /* header is only its period */
  const unit = String(col.key||'') + ' ' + String(col.unit||'') + ' ' + head;
  if(NON_PERSON_UNIT.test(unit) && !COUNT_UNIT.test(unit)) return false;
  if(/count|total|opening|closing|active|caseload|not found|deceased|orphan|supported|reached|issued|seen/i.test(head) && !NON_PERSON_UNIT.test(head)) return true;
  return headers ? headers.some(h => COUNT_UNIT.test(h) && !NON_PERSON_UNIT.test(h)) : false;
}
function smallCount(value, col, headers){
  if(value === null || value === undefined || typeof value === 'boolean') return null;
  const n = typeof value === 'number' ? value : (typeof value === 'string' && /^\s*\d[\d,]*\s*$/.test(value) ? Number(value.replace(/,/g,'')) : NaN);
  if(!Number.isFinite(n) || n < 1 || n >= SMALL_COUNT_MIN) return null;
  const colKey = String((col&&col.key)||'');
  if(/^(period|year|month|week|no|number|date|code|id|ref|rank|order|index|pct|percent|age)$/i.test(colKey)) return null;
  if(col && (col.money || col.raw)) return null;
  if(col && col.label && NUMERIC_COL.test(String(col.label).trim()) && !col.unit) return null;
  if(!isPersonCount(null, col, headers)) return null;
  return { n, text: 'Fewer than ' + SMALL_COUNT_MIN };
}
function table(cols, rows, opts={}){
  if(!rows.length) return opts.empty || emptyState('No records', opts.emptyMsg||'Nothing matches the current filter.', 'file');
  const head = cols.map(c=>`<th class="${c.cls||''}" ${c.w?`style="width:${c.w}"`:''}>${c.label}</th>`).join('');
  /* Differencing: when a total column sits beside two or more count columns,
     the total is the number nobody published, and it is what two withheld cells
     are subtracted from. One published count with the total is already public;
     two counts plus the total is a third count. */
  const countCols = cols.filter(c=>isPersonCount(null,c,cols.map(x=>String(x.label||''))));
  const totalCols = cols.filter(c=>typeof c.total==='function');
  const hideTotal = totalCols.length > 0 && countCols.length >= 2;
  const headers = cols.map(c=>String(c.label||''));
  const body = rows.map((r,i)=>{
    /* data-label lets a narrow screen turn each row into a small card rather
       than a table that has to be dragged sideways. */
    const tds = cols.map(c=>{
      const lbl = esc(String(c.label||'').replace(/"/g,''));
      if(hideTotal && typeof c.total==='function')
        return `<td class="${c.cls||''}" data-label="${lbl}" title="Withheld: two or more counts are shown beside this total, which would let it be subtracted to recover one of them.">Withheld</td>`;
      if(typeof c.render==='function')
        return `<td class="${c.cls||''}" data-label="${lbl}">${c.render(r,i)}</td>`;
      const small = smallCount(r[c.key], c, headers);
      if(small) return `<td class="${c.cls||''}" data-label="${lbl}" title="Counts of one to four people are withheld as a band. The figure is between 1 and 4.">${small.text}</td>`;
      return `<td class="${c.cls||''}" data-label="${lbl}">${esc(r[c.key]??'')}</td>`;
    }).join('');
    return `<tr ${opts.rowAttr?opts.rowAttr(r):''}>${tds}</tr>`;
  }).join('');
  return `<div class="tbl-wrap"><table class="tbl ${opts.click?'click':''} ${opts.compact?'compact':''}"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}
function progressBar(value, max, tone=''){
  const p = clamp(Math.round((value/(max||1))*100),0,100);
  return `<div class="progress ${tone}"><i style="width:${p}%"></i></div>`;
}
function barChart(rows, {valueKey='value', labelKey='label', fmt=v=>num(v), max=null}={}){
  const m = Math.max(Number(max)||0, ...rows.map(r=>Math.abs(Number(r[valueKey])||0)), 1);
  return `<div class="bars">${rows.map(r=>`
    <div class="bar-row"><div class="lb" title="${esc(r[labelKey])}">${esc(r[labelKey])}</div>
    <div class="bar-track"><div class="bar-fill" style="width:${clamp((Math.abs(Number(r[valueKey])||0)/m)*100,1,100)}%"></div></div>
    <div class="vl">${fmt(r[valueKey])}</div></div>`).join('')}</div>`;
}
function donut(segments, size=132){
  const seg = (segments||[]).filter(s=>Number(s.value)>0);
  const total = seg.reduce((n,s)=>n+Number(s.value),0)||1;
  let a=0; const r=48, c=66, sw=20;
  const circ = 2*Math.PI*r;
  const gap = seg.length > 1 ? 1.8 : 0;
  const arcs = seg.map(s=>{
    const frac=Number(s.value)/total, dash=Math.max(0.5, frac*circ - gap), off=a*circ; a+=frac;
    return `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${s.color}" stroke-width="${sw}"
      stroke-dasharray="${dash.toFixed(2)} ${(circ-dash).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 ${c} ${c})"><title>${esc(s.label)}: ${num(s.value)} (${(frac*100).toFixed(1)}%)</title></circle>`;
  }).join('');
  return `<div class="donut-inline-clean" style="display:inline-flex;align-items:center;gap:12px">
    <svg width="${size}" height="${size}" viewBox="0 0 132 132" role="img" aria-label="Distribution total ${num(total)}">
      <circle cx="66" cy="66" r="48" fill="none" stroke="var(--line-2)" stroke-width="20"/>${arcs}
    </svg>
    <div><div class="xs muted" style="text-transform:uppercase;letter-spacing:.06em;font-weight:700">Total</div><div class="mono bold" style="font-size:18px;color:var(--ink)">${num(total)}</div></div>
  </div>`;
}
function legend(segments){
  return `<div class="legend">${segments.map(s=>`<div class="li"><span class="sw" style="background:${s.color}"></span>${esc(s.label)}<span class="n">${num(s.value)}</span></div>`).join('')}</div>`;
}
function avatarFor(name, color, photo){
  const fill = (typeof WTHEME!=='undefined')? WTHEME.safeFill(color||'#C8102E') : (color||'#C8102E');
  if(photo) return `<div class="avatar avatar-photo" style="background:${fill}"><img src="${photo}" alt=""></div>`;
  return `<div class="avatar" style="background:${fill}">${initials(name)}</div>`;
}
function note(text, icon='info'){
  return `<div class="note">${ic(icon,15)}<span>${text}</span></div>`;
}
function alertBox(kind, title, body){
  return `<div class="alert ${kind}">${ic(kind==='crit'?'alert':kind==='warn'?'alert':kind==='ok'?'check':'info',18)}<div><b>${esc(title)}</b>${body}</div></div>`;
}

/* ---------------- Modal & toast ---------------- */
let modalStack=[];
/* Async submissions may finish after another sheet was stacked, the original
   fields were edited, or the session/scope changed. Capture only in memory;
   never close or redraw a different/currently edited form on an old reply. */
function captureSubmittedForm(form){
  let context=null;
  try{
    context=typeof SYNC!=='undefined' && SYNC.readContext ? SYNC.readContext() : null;
    const sheet=form?.closest?.('.modal-back'),surface=sheet||form;
    const fields=Array.from(form?.elements||[]).filter(el=>/^(INPUT|SELECT|TEXTAREA)$/i.test(String(el.tagName||'')));
    const values=fields.map(el=>JSON.stringify([el.name,el.type,el.value,Boolean(el.checked),Boolean(el.disabled),
      el.options?Array.from(el.options,o=>Boolean(o.selected)):null,
      el.files?Array.from(el.files,f=>[f.name,f.size,f.type,f.lastModified]):null]));
    const files=fields.map(el=>el.files?Array.from(el.files):null);
    // Acknowledging the submitted fields must not close a sheet containing a
    // newer contenteditable edit, widget, canvas or live signature stroke.
    const markup=surface && typeof surface.outerHTML==='string' ? surface.outerHTML : null;
    const canvases=surface?.querySelectorAll?Array.from(surface.querySelectorAll('canvas')):[];
    const pixels=canvases.map(el=>{if(typeof el.toDataURL!=='function')throw Error('Canvas cannot be checked');return el.toDataURL();});
    const inkNodes=surface?.querySelectorAll?Array.from(surface.querySelectorAll('[data-ink-id],[data-ink-record]')):[];
    const inkIds=Array.from(new Set(inkNodes.map(el=>el.getAttribute('data-ink-id')||el.getAttribute('data-ink-record')).filter(Boolean)));
    const inkVersions=inkIds.map(id=>{
      if(typeof INK_PAD==='undefined' || typeof INK_PAD.version!=='function')throw Error('Signature cannot be checked');
      const v=INK_PAD.version(id);if(!Number.isSafeInteger(v))throw Error('Signature belongs to another session');return v;
    });
    return {form,sheet,context,fields,values,files,markup,canvases,pixels,inkIds,inkVersions};
  }catch(_e){return {form,context,captureFailed:true};}
}
function submittedFormSameSession(c){
  return Boolean(c && c.context && typeof SYNC!=='undefined' && SYNC.sameReadContext(c.context));
}
function submittedFormUnchanged(c){
  if(!submittedFormSameSession(c) || c.captureFailed || !c.form || c.form.isConnected===false) return false;
  if(c.sheet){
    if(c.sheet.isConnected===false || modalStack[modalStack.length-1]!==c.sheet ||
       !modalStack.includes(c.sheet) || c.form.closest?.('.modal-back')!==c.sheet)return false;
  }else if(c.form.closest?.('.modal-back') || modalStack.length)return false;
  try{
    const now=captureSubmittedForm(c.form);
    if(!now || now.fields.length!==c.fields.length || now.markup!==c.markup ||
       now.canvases.length!==c.canvases.length || now.inkIds.length!==c.inkIds.length ||
       !now.canvases.every((el,i)=>el===c.canvases[i] && now.pixels[i]===c.pixels[i]) ||
       !now.inkIds.every((id,i)=>id===c.inkIds[i] && now.inkVersions[i]===c.inkVersions[i])) return false;
    return now.fields.every((el,i)=>el===c.fields[i] && now.values[i]===c.values[i] &&
      (now.files[i]===null && c.files[i]===null || now.files[i] && c.files[i] &&
        now.files[i].length===c.files[i].length && now.files[i].every((f,n)=>f===c.files[i][n])));
  }catch(_e){return false;}
}
/* A saved action can leave its original form visible when newer edits or a
   stacked sheet need protection. Do not turn another click into a fresh action
   after a receipt is evicted or the server is restored. Keep the newer entries
   available to copy/review instead. This marker is page-only, not recovery. */
function canSubmitUnconfirmedForm(form){
  if(form?.dataset?.actionConfirmed==='true'){
    toast('Earlier action already confirmed','The entries were kept for review. Do not submit this form again; copy or review any newer work before opening a fresh form.','warn');
    return false;
  }
  return true;
}
function markRequestFormsConfirmed(requestId){
  if(!requestId)return;
  try{for(const form of document.querySelectorAll('form')){
    const fields=form.elements?Array.from(form.elements):[];
    if(fields.some(el=>el.name==='requestId' && el.value===requestId) && form.dataset)form.dataset.actionConfirmed='true';
  }}catch(_e){}
}
function completeSubmittedForm(c){
  if(!submittedFormSameSession(c))return false;
  // An unrelated dirty form must not be lost by a follow-up render either.
  if(!submittedFormUnchanged(c) || unsubmittedFormPending(c.form)){
    if(c.form?.dataset)c.form.dataset.actionConfirmed='true';
    if(typeof SYNC!=='undefined')SYNC.pendingRemote=true;
    toast('Earlier action confirmed','The submitted action was saved, but newer or other entries were kept. Do not submit this form again; review the entries before opening a fresh form.','warn');
    return false;
  }
  if(c.sheet)closeModal(true);
  return true;
}
function openModal({title, sub='', body, footer='', wide=false, narrow=false, stack=false, onMount, allowDraft=true, documentPreview=false}){
  /* A new informational sheet is not permission to discard an unfinished
     form underneath it. Keep that form in the stack even when the caller did
     not explicitly request a stacked sheet. */
  if(!stack && modalStack.some(hasDirtyModalForm)) stack=true;
  /* Remove closing frames only when replacing, never while stacking over a
     live form. */
  if(!stack || !modalStack.length) $$('.modal-back').forEach(el=>{ try{ el.remove(); }catch(e){} });
  if(!stack && modalStack.length) closeAllModals();
  const back = document.createElement('div');
  back.className='modal-back';
  back.__initial = '';
  back.__allowDraft = allowDraft;
  const formMatch = String(body||'').match(/data-form="([^"]+)"/);
  let draftForm=null;
  if(allowDraft && typeof loadDraft==='function'){
    try{ const probe=document.createElement('div'); probe.innerHTML=String(body||''); draftForm=probe.querySelector('form[data-form]')||probe.querySelector('form[id]'); }catch(_e){}
  }
  const autoFormId=(draftForm && (draftForm.dataset?.form||draftForm.id)) || (formMatch ? formMatch[1] : '');
  let resolvedFooter = footer || '';
  if(allowDraft && autoFormId && resolvedFooter && !/save-form-draft|draft-save-close|submit-publication/.test(resolvedFooter)){
    resolvedFooter = resolvedFooter.replace(
      /(<button[^>]*data-act="(?:close-modal|modal-close)"[^>]*>[\s\S]*?<\/button>)/,
      `$1<button type="button" class="btn btn-ghost" data-act="draft-save-close" data-draftid="${esc(autoFormId)}">Save draft</button>`
    );
  }
  const openedDraft=draftForm && typeof readDeviceDraft==='function' ? readDeviceDraft(autoFormId,draftForm) : null;
  const hasSavedDraft = draftForm && loadDraft(autoFormId,draftForm);
  if(openedDraft) back.__draftBaseline=openedDraft.ok ? {key:openedDraft.key,raw:openedDraft.raw} : {key:null,raw:null};
  const restoredNote = hasSavedDraft
    ? `<div class="alert warn" style="margin-bottom:12px">${ic('save',16)}<div style="flex:1"><b data-draft-title>Device draft restored</b><span class="small" data-draft-note> It may be out of date or already submitted. Review every field before submitting, or discard below.</span></div><button type="button" class="btn btn-xs btn-ghost" data-act="discard-draft" data-draftid="${esc(autoFormId)}">Discard draft</button></div>`
    : openedDraft?.legacyHeld
      ? `<div class="alert warn" style="margin-bottom:12px"><div><b>Older device draft retained</b><span class="small">Its account ownership cannot be verified from the old copy. It was not opened, replaced or discarded. Preserve browser data and arrange authorised review.</span></div></div>`
      : '';
  back.innerHTML = `<div class="modal ${wide?'wide':''} ${narrow?'narrow':''} ${documentPreview?'document-preview':''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="modal-h"><div><h3>${esc(title)}</h3>${sub?`<div class="sub">${sub}</div>`:''}</div>
    <button type="button" class="x" data-act="close-modal" aria-label="Close">${ic('x',18)}</button></div>
    <div class="modal-b">${restoredNote}${body}</div>
    ${resolvedFooter?`<div class="modal-f">${resolvedFooter}</div>`:''}</div>`;
  document.body.appendChild(back);
  modalStack.push(back);
  if(hasSavedDraft && typeof applyDraft === 'function'){
    let restored=false;
    try{ restored=applyDraft(autoFormId, back)===true; }catch(_e){}
    if(!restored){
      back.__draftRestorationIncomplete=true;
      const title=back.querySelector('[data-draft-title]'), note=back.querySelector('[data-draft-note]');
      if(title) title.textContent='Device draft could not be restored';
      if(note) note.textContent=' The form or its choices changed, or this is an older incomplete draft. The retained copy was not replaced. Review the original record and discard the device copy only if appropriate.';
    }
  }
  back.addEventListener('mousedown', e=>{ if(e.target===back) closeModal(); });
  back.addEventListener('input',e=>{if(e.target?.isContentEditable)back.__nonFieldDirty=true;});
  if(onMount) setTimeout(()=>onMount(back),0);
  const f = back.querySelector('input,select,textarea,button'); if(f) f.focus();
  setTimeout(()=>{ const b=back.querySelector('.modal-b'); back.__initial = b? b.innerHTML : ''; },0);
  return back;
}
// An arbitrary canvas cannot be serialized as a form draft; an in-progress
// signature must count as work even before its hidden control is updated.
function dirtyFormCanvases(root){
  try{
    for(const canvas of Array.from(root?.querySelectorAll?.('canvas')||[])){
      const id=canvas.getAttribute('data-ink-id');
      if(!id || typeof INK_PAD==='undefined' || INK_PAD.error(id) || !INK_PAD.isEmpty(id))return true;
    }
    return false;
  }catch(_e){return true;}
}
/* True when the open form differs from the state it was opened in. */
function modalDirty(back=modalStack[modalStack.length-1]){
  if(!back) return false;
  const b = back.querySelector('.modal-b') || back;
  if(!b) return false;
  if(back.__nonFieldDirty || dirtyFormCanvases(b))return true;
  if(back.__initial && b.innerHTML !== back.__initial) return true;
  const fields = [...b.querySelectorAll('input,select,textarea')];
  /* A control can be associated using form="..." even when it is outside
     the form or dialog. Treat its entries as unfinished work as well. */
  for(const form of b.querySelectorAll('form')) if(form.elements) fields.push(...Array.from(form.elements));
  return fields.some(formFieldDirty);
}
function hasDirtyModalForm(back){
  return Boolean(back && back.querySelector && back.querySelector('form') && modalDirty(back));
}
function formControlDisabled(el){
  try{ return Boolean(el.disabled || (el.matches && el.matches(':disabled'))); }catch(_e){ return Boolean(el.disabled); }
}
function formFieldDirty(el){
  const type=String(el.type||'').toLowerCase();
  /* A person can enter data before a script disables the control (including a
     disabled fieldset). Disabling it does not make those entries disappear. */
  if(['button','submit','reset','image'].includes(type)) return false;
  if(type==='hidden') return Boolean(el.hasAttribute && el.hasAttribute('data-ink-record') && el.value!==el.defaultValue);
  if(type==='checkbox'||type==='radio') return el.checked!==el.defaultChecked;
  if(type==='file') return Boolean(el.files && el.files.length);
  if(String(el.tagName||'').toUpperCase()==='SELECT' && el.options){
    const options=Array.from(el.options), defaults=options.map((o,i)=>o.defaultSelected?i:-1).filter(i=>i>=0);
    if(el.multiple) return options.some(o=>o.selected!==o.defaultSelected);
    return el.selectedIndex!==(defaults.length?defaults[defaults.length-1]:(options.length?0:-1));
  }
  return typeof el.defaultValue==='string' && el.value!==el.defaultValue;
}
/* An unsent form is not a DB patch. Do not call a session saved, discard a
   sheet on sign-out, or permit an unguarded reload just because SYNC is clean.
   Search/filter and credential-only forms do not constitute submitted work. */
function unsubmittedFormPending(exceptForm=null){
  const ignored=name=>/^(?:login6|mustchange6|live-switch-account|sync-auth)$/.test(name)||/(?:^|[-_])(search|filter)$/.test(name);
  for(const back of modalStack){
    const forms=back && back.querySelectorAll ? Array.from(back.querySelectorAll('form')) : [];
    if(forms.some(form=>form!==exceptForm && !ignored(String(form.dataset && form.dataset.form || form.id || ''))) && modalDirty(back)) return true;
  }
  try{
    // Dynamically inserted forms may not have a routing id. Unidentified work
    // is not evidence of an empty form; protect it as conservatively as any
    // other non-search form.
    for(const form of document.querySelectorAll('form')){
      if(form===exceptForm || form.closest && form.closest('.modal-back')) continue;
      const name=String(form.dataset && form.dataset.form || form.id || '');
      const fields=form.elements ? Array.from(form.elements) : Array.from(form.querySelectorAll('input,select,textarea'));
      // Inline rich-text controls have no reliable default value to compare;
      // keep them until deliberately finished rather than guessing they are empty.
      if(!ignored(name) && (fields.some(formFieldDirty) || dirtyFormCanvases(form) ||
        form.querySelector?.('[contenteditable]:not([contenteditable="false"])'))) return true;
    }
  }catch(_e){}
  return false;
}
function closeModal(force){
  const back = modalStack[modalStack.length-1];
  if(back && !force && back.__allowDraft===false && modalDirty()){
    if(typeof window.confirm!=='function' || !window.confirm('Close this form without submitting? Your unsent entries will be lost.')) return;
    if(modalStack[modalStack.length-1]===back){ modalStack.pop(); dismissSheet(back); }
    return;
  }
  let shouldClose=true;
  try{
    if(back && !force && modalDirty()){
      const uidPref = (DB.db && DB.db.personalPrefs && AUTH.user && DB.db.personalPrefs[AUTH.user.id]) || {};
      const mode = uidPref.cancelPolicy || (DB.db && DB.db.settings && DB.db.settings.cancelPolicy) || 'autosave';
      const formEl = back.querySelector('form[data-form]') || back.querySelector('form[id]') || back.querySelector('form');
      const htmlMatch = String(back.innerHTML || back._html || '').match(/data-form="([^"]+)"/);
      const fid = (formEl && formEl.dataset && (formEl.dataset.form || formEl.id)) || (htmlMatch ? htmlMatch[1] : '');
      if(mode === 'autodiscard'){
        if(fid && typeof clearDraft === 'function' && !clearDraft(fid,formEl)){
          toast('Draft not discarded','The existing device copy could not be checked or removed. The form remains open.','warn');
          shouldClose=false;
        }else toast('Entry discarded', 'Cancelled and returned to your workspace.', 'info');
      } else if(fid && typeof saveDraft === 'function'){
        const saved = saveDraft(fid, formEl || back);
        if(saved) toast('Saved as draft', 'An unencrypted device copy was read back. Storage is not guaranteed; passwords, files and drawn marks are excluded.', 'ok');
        else {
          toast('Draft not retained', 'Some entries cannot be restored, an existing draft changed, or device storage could not be confirmed. The form is still open.', 'warn');
          shouldClose=typeof window.confirm==='function' && window.confirm('This draft could not be safely retained. Close and discard the unsent entries anyway?');
        }
      }else{
        toast('Draft not retained','This form cannot be reopened as a draft. The entries remain open.','warn');
        shouldClose=typeof window.confirm==='function' && window.confirm('This form cannot be saved as a device draft. Close and discard the unsent entries anyway?');
      }
    }
  }catch(e){
    toast('Draft not retained', 'The form could not be saved as a draft and remains open.', 'warn');
    shouldClose=typeof window.confirm==='function' && window.confirm('The draft could not be retained. Close and discard the unsent entries anyway?');
  }finally{
    /* A stacked confirmation/print/call sheet is not permission to discard a
       dirty form underneath it. Close only the sheet the person dismissed. */
    if(shouldClose && modalStack[modalStack.length-1]===back){ modalStack.pop(); dismissSheet(back); }
  }
}
/* A dismissed sheet plays its closing frame before it is removed. The class is
   the stylesheet's, the timing is this function's, and removal still happens
   even if the browser never fires a transition (a hidden tab, or a reader who
   asked for reduced motion): nothing may keep a dialog on screen, and nothing
   waits on an animation to finish before the workspace is usable again. */
const SHEET_CLOSE_MS = 120;
function dismissSheet(back){
  if(!back) return;
  const finish = ()=>{ try{ back.remove(); }catch(e){} };
  let done = false;
  const once = ()=>{ if(done) return; done = true; finish(); };
  try{
    const calm = typeof document!=='undefined' && document.documentElement &&
      document.documentElement.getAttribute && document.documentElement.getAttribute('data-calm')==='on';
    if(calm || !back.classList || typeof back.classList.add!=='function'){ once(); return; }
    back.classList.add('is-closing');
    back.addEventListener('animationend', once, { once:true });
    setTimeout(once, SHEET_CLOSE_MS + 60);
  }catch(e){ once(); }
}
/* Close a specific incidental sheet without touching another sheet's work. */
function dismissModal(back){
  const index=modalStack.indexOf(back);
  if(index<0) return false;
  modalStack.splice(index,1); dismissSheet(back); return true;
}
function closeAllModals(force=false){
  if(!force && modalStack.some(hasDirtyModalForm)){
    toast('Finish the open form','Submit it or deliberately close it before leaving the form.','warn');
    return false;
  }
  while(modalStack.length){ dismissSheet(modalStack.pop()); }
  $$('.modal-back').forEach(dismissSheet);
  return true;
}
function toast(title, msg='', kind='ok'){
  const normKind = (kind==='err' || kind==='crit' || kind==='error' || kind==='danger') ? 'err' : (kind==='warn' || kind==='warning') ? 'warn' : 'ok';
  let host = $('.toasts');
  if(!host){ host=document.createElement('div'); host.className='toasts'; document.body.appendChild(host); }
  const el = document.createElement('div');
  el.className='toast '+normKind;
  el.innerHTML = `<div style="color:${normKind==='err'?'var(--crit)':normKind==='warn'?'#D28A00':'var(--ok)'}">${ic(normKind==='err'?'alert':normKind==='warn'?'alert':'check',18)}</div>
    <div><b>${esc(title)}</b>${msg?`<span>${msg}</span>`:''}</div>`;
  host.appendChild(el);
  setTimeout(()=>{ el.style.opacity='0'; el.style.transform='translateX(20px)'; el.style.transition='.25s'; setTimeout(()=>el.remove(),260); }, 4200);
}
function confirmDialog(title, msg, onYes, yesLabel='Confirm', danger=false){
  openModal({ title, narrow:true, stack:true, body:`<p style="color:var(--ink-2);font-size:13.6px">${msg}</p>`,
    footer:`<button type="button" class="btn btn-ghost" data-act="close-modal">Cancel</button>
      <button type="button" class="btn ${danger?'btn-danger':'btn-primary'}" data-act="confirm-yes">${esc(yesLabel)}</button>`});
  window.__confirmYes = ()=>{ closeModal(true); onYes&&onYes(); };
}
