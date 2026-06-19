const { Expo } = require('expo-server-sdk');
const expo = new Expo();

async function sendPushNotification(pushToken, title, body, data = {}) {
  if (!pushToken || !Expo.isExpoPushToken(pushToken)) {
    console.log('Invalid or missing push token:', pushToken);
    return;
  }

  const message = {
    to:       pushToken,
    sound:    'default',
    title,
    body,
    data,
    priority: 'high',
  };

  try {
    const ticket = await expo.sendPushNotificationsAsync([message]);
    console.log('Push sent:', ticket);
  } catch (err) {
    console.log('Push notification error:', err.message);
  }
}

module.exports = { sendPushNotification };