'use strict';

module.exports = [
  {
    type: 'heading',
    defaultValue: 'Fields of Gold',
    size: 1
  },
  {
    type: 'section',
    items: [
      {
        type: 'heading',
        defaultValue: 'Background'
      },
      {
        type: 'select',
        messageKey: 'BACKGROUND',
        defaultValue: '4',
        label: 'Image',
        options: [
          {label: 'Aquarium', value: '0'},
          {label: 'Leopard', value: '1'},
          {label: 'Tropical Paradise', value: '2'},
          {label: 'Pasture', value: '3'},
          {label: 'Sea Sunset', value: '4'},
          {label: 'Sun Beams', value: '5'},
          {label: 'Custom Photo', value: '6'}
        ]
      },
      {
        type: 'slider',
        messageKey: 'SHADE',
        defaultValue: 70,
        label: 'Background shade',
        description: '0% leaves the photo unchanged; 100% makes the area outside the digits black.',
        min: 0,
        max: 100,
        step: 10
      },
      {
        type: 'text',
        id: 'photo-picker-host',
        defaultValue:
          '<div style="padding-top:.35rem">' +
            '<label for="fog-photo-file" style="display:block;font-weight:bold;padding-bottom:.35rem">Photo file</label>' +
            '<input id="fog-photo-file" type="file" accept="image/*" style="display:block;width:100%">' +
            '<div style="padding-top:.4rem;color:#999;font-size:.9em">If your Android phone app does not open the file chooser, use the URL option below.</div>' +
            '<div style="padding:.75rem 0 .35rem;font-weight:bold">Or use a direct image URL</div>' +
            '<input id="fog-photo-url" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://example.com/photo.jpg" style="display:block;width:100%;box-sizing:border-box">' +
            '<button id="fog-photo-url-load" type="button" style="display:block;width:100%;margin-top:.45rem;padding:.65rem">Load image URL</button>' +
            '<button id="fog-photo-url-proxy" type="button" style="display:none;width:100%;margin-top:.45rem;padding:.65rem">Retry through wsrv.nl</button>' +
            '<div id="fog-photo-url-proxy-note" style="display:none;padding-top:.4rem;color:#d9a75f;font-size:.9em">Public images only: wsrv.nl will receive the URL and fetch and cache the image. Do not use private or signed links.</div>' +
            '<div style="padding-top:.4rem;color:#999;font-size:.9em">Use a direct HTTPS link to an image. If its host blocks browser access, a compatibility retry will be offered.</div>' +
            '<div id="fog-photo-status" style="padding:.55rem 0;color:#aaa">Choose a photo file or load an image URL to crop and preview it.</div>' +
            '<canvas id="fog-photo-preview" style="display:none;max-width:100%;height:auto;margin:0 auto;border:1px solid #555;background:#000"></canvas>' +
          '</div>'
      },
      {
        // This value is returned once when the page closes. index.js removes it
        // before persisting ordinary Clay settings or preparing AppMessage data.
        type: 'input',
        id: 'photo-pbi-value',
        messageKey: '__PHOTO_PBI',
        defaultValue: '',
        attributes: {
          type: 'hidden'
        }
      }
    ]
  },
  {
    type: 'submit',
    defaultValue: 'Save'
  },
  {
    type: 'text',
    defaultValue: 'When watch storage is large enough, custom photos persist on the watch. Otherwise the phone keeps a copy and resends it after the watchface restarts.'
  }
];
