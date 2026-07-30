const { RESEND_API_KEY, MAIL_FROM, BOT_USERNAME } = require('./config');

async function sendCodeEmail(email, code, planLabel, durationLabel) {
  if (!RESEND_API_KEY) {
    console.log(`[MAIL] (non envoyé, RESEND_API_KEY manquante) À: ${email} — Code ${code}`);
    return false;
  }

  const html = `
    <p>Merci pour votre achat Flight Tracker !</p>
    <p>Plan : <strong>${planLabel}</strong> — ${durationLabel}</p>
    <p>Votre code d'activation :</p>
    <p style="font-size:22px; font-weight:bold; letter-spacing:1px;">${code}</p>
    <p>Pour l'activer : rendez-vous sur <a href="${process.env.SITE_URL || 'https://flighttracker.app'}/app/activer">Flight Tracker</a>, connectez-vous et entrez ce code dans la section Abonnement.</p>
  `;

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: MAIL_FROM,
      to: [email],
      subject: `Votre code d'activation Flight Tracker — ${code}`,
      html
    })
  });

  if (!res.ok) {
    const text = await res.text();
    console.error('[MAIL] Erreur Resend:', res.status, text);
    return false;
  }
  return true;
}

module.exports = { sendCodeEmail };
