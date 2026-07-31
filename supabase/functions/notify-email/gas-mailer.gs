function doPost(e) {
  try {
    const expectedSecret = PropertiesService.getScriptProperties().getProperty('cn133-mail-secret-2026');
    const body = JSON.parse(e.postData.contents || '{}');
    if (!expectedSecret || body.secret !== expectedSecret) {
      return json_({ ok: false, error: 'Invalid secret' });
    }

    const emails = Array.isArray(body.emails) ? body.emails : [];
    emails.forEach((mail) => {
      if (!mail.to || !mail.subject || !mail.html) return;
      GmailApp.sendEmail(mail.to, mail.subject, '', {
        name: body.senderName || 'Cong No 133',
        htmlBody: mail.html,
      });
    });

    return json_({ ok: true, sent: emails.length });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

function json_(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
