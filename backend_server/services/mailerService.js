const nodemailer = require('nodemailer');

async function sendOtpEmail(email, otp) {
  const {
    SMTP_HOST,
    SMTP_PORT,
    SMTP_USER,
    SMTP_PASS,
    EMAIL_USER,
    EMAIL_PASS,
    EMAIL_FROM
  } = process.env;

  const user = SMTP_USER || EMAIL_USER;
  const pass = SMTP_PASS || EMAIL_PASS;
  if (!user || !pass) {
    throw new Error('SMTP_USER/EMAIL_USER and SMTP_PASS/EMAIL_PASS are required to send OTP emails');
  }

  let transportConfig;
  if (!SMTP_HOST || SMTP_HOST === 'smtp.gmail.com') {
    transportConfig = {
      service: 'gmail',
      auth: { user, pass }
    };
  } else {
    if (!SMTP_PORT) {
      throw new Error('SMTP_PORT is required when SMTP_HOST is set');
    }
    const port = Number(SMTP_PORT);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('SMTP_PORT must be a valid port number');
    }
    transportConfig = {
      host: SMTP_HOST,
      port,
      secure: port === 465,
      auth: { user, pass }
    };
  }

  const transporter = nodemailer.createTransport(transportConfig);

  await transporter.sendMail({
    from: EMAIL_FROM || user,
    to: email,
    subject: 'Your Status App verification code',
    text: `Your verification code is ${otp}. It expires in 10 minutes.`,
    html: `<p>Your verification code is <strong>${otp}</strong>.</p><p>It expires in 10 minutes.</p>`
  });
}

module.exports = { sendOtpEmail };
