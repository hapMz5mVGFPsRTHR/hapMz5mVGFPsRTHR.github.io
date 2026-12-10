// Word-Vorschau im abgeschotteten Rahmen: bekommt die Datei von der Seite und zeigt sie mit docx-preview an.
addEventListener('message', async event => {
  if (event.source !== parent || !(event.data instanceof ArrayBuffer)) return;
  document.body.replaceChildren();
  try {
    await docx.renderAsync(event.data, document.body, null, { ignoreLastRenderedPageBreak: true, useBase64URL: false });
  } catch {
    document.body.textContent = 'Diese Word-Datei lässt sich hier nicht anzeigen. Bitte herunterladen.';
  }
});
