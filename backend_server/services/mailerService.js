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

  const fromSender = EMAIL_FROM || `CraftUs Status App <${user}>`;

  const htmlContent = `
    <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; max-width: 520px; margin: 0 auto; background-color: #ffffff; border-radius: 16px; overflow: hidden; border: 1px solid #e2e8f0; box-shadow: 0 10px 25px rgba(0,0,0,0.05);">
      <div style="background: linear-gradient(135deg, #6D28D9 0%, #8B5CF6 50%, #EC4899 100%); padding: 32px 24px; text-align: center;">
        <div style="width: 72px; height: 72px; background-color: #ffffff; border-radius: 20px; margin: 0 auto 16px; padding: 4px; box-shadow: 0 8px 16px rgba(0,0,0,0.2);">
          <img src="https://image.pollinations.ai/prompt/CraftUs%20purple%20sparkle%20logo%20icon?width=150&height=150&nologo=true" alt="CraftUs Logo" style="width: 100%; height: 100%; object-fit: cover; border-radius: 16px;" />
        </div>
        <h1 style="color: #ffffff; margin: 0; font-size: 26px; font-weight: 800; letter-spacing: 1px;">CraftUs</h1>
        <p style="color: #e0e7ff; margin: 6px 0 0; font-size: 14px; font-weight: 500;">Daily Status Banners & AI Magic</p>
      </div>
      <div style="padding: 32px 28px; text-align: center;">
        <h2 style="color: #0f172a; margin-top: 0; font-size: 20px; font-weight: 700;">Email Verification Code</h2>
        <p style="color: #475569; font-size: 14px; line-height: 1.5; margin-bottom: 24px;">Please use the following 6-digit verification code to complete your login on CraftUs:</p>
        <div style="background: linear-gradient(135deg, #f3e8ff 0%, #e0e7ff 100%); border: 2px dashed #8b5cf6; border-radius: 12px; padding: 18px 24px; display: inline-block; margin-bottom: 24px;">
          <span style="font-size: 36px; font-weight: 900; color: #6d28d9; letter-spacing: 8px; font-family: monospace;">${otp}</span>
        </div>
        <p style="color: #64748b; font-size: 12px; margin: 0;">This code is valid for 10 minutes. If you did not request this code, please ignore this email.</p>
      </div>
      <div style="background-color: #f8fafc; padding: 16px 24px; text-align: center; border-top: 1px solid #f1f5f9;">
        <p style="color: #94a3b8; font-size: 12px; margin: 0;">© ${new Date().getFullYear()} CraftUs. All rights reserved.</p>
      </div>
    </div>
  `;

  await transporter.sendMail({
    from: fromSender,
    to: email,
    subject: '✨ Your CraftUs Verification Code',
    text: `Your CraftUs verification code is ${otp}. It expires in 10 minutes.`,
    html: htmlContent
  });
}

module.exports = { sendOtpEmail };
