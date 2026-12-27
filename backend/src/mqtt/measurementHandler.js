
const Device = require('../models/Device');
const Batch = require('../models/Batch');
const Measurement = require('../models/Measurement');
const Alert = require('../models/Alert');
const AuditLog = require('../models/AuditLog');
const Command = require('../models/Command');
const { publishCommand } = require('./mqttClient');

const MAX_GAP_SECONDS = Number(
  process.env.MAX_MEASUREMENT_GAP_SECONDS || 120
);

async function createAlert({
  type,
  deviceId,
  batchId,
  value,
  message,
  severity = 'warning',
}) {
  const existingAlert = await Alert.findOne({
    type,
    deviceId,
    batch: batchId,
    status: 'new',
  });

  if (existingAlert) return false;

  await Alert.create({
    type,
    deviceId,
    batch: batchId,
    value,
    message,
    severity,
  });

  return true;
}

// Crée l'alerte de seuil et, si elle est nouvelle, allume la LED de l'appareil
async function createThresholdAlert(alert) {
  const created = await createAlert(alert);
  if (!created) return;

  const command = await Command.create({
    deviceId: alert.deviceId,
    action: 'LED_ON',
    source: 'SYSTEM',
  });

  let details = `AUTO_LED_ON ${alert.type} value=${alert.value}`;

  try {
    await publishCommand({
      commandId: command._id.toString(),
      command: 'ON',
    });
  } catch (error) {
    command.status = 'failed';
    await command.save();
    details += ` failed: ${error.message}`;
    console.error('Automatic LED command error:', error.message);
  }

  await AuditLog.create({
    userEmail: 'system',
    action: 'COMMAND_SENT',
    resource: 'Command',
    resourceId: command._id.toString(),
    details,
  });
}

async function handleMeasurement(message) {
  try {
    const data = JSON.parse(message.toString());

    const { deviceId, temperature, humidity, source } = data;

    if (
      typeof deviceId !== 'string' ||
      !deviceId.trim() ||
      typeof temperature !== 'number' ||
      !Number.isFinite(temperature) ||
      typeof humidity !== 'number' ||
      !Number.isFinite(humidity) ||
      humidity < 0 ||
      humidity > 100 ||
      !['real', 'simulated'].includes(source)
    ) {
      console.error('Invalid measurement data:', data);
      return;
    }

    const timestamp = data.timestamp
      ? new Date(data.timestamp)
      : new Date();

    if (Number.isNaN(timestamp.getTime())) {
      console.error('Invalid measurement timestamp');
      return;
    }

    const device = await Device.findOne({
      deviceId: deviceId.trim(),
    }).populate('batch');

    let batch = device ? device.batch : null;
    let batchId = batch ? batch._id : null;

    let outOfRange = false;

    if (batch) {
      outOfRange =
        temperature < batch.tempMin ||
        temperature > batch.tempMax ||
        humidity < batch.humidityMin ||
        humidity > batch.humidityMax;
    }

    const previousMeasurement = await Measurement.findOne({
      deviceId: deviceId.trim(),
      timestamp: { $lt: timestamp },
    }).sort({ timestamp: -1 });

    if (device) {
      device.status = 'online';
      device.lastSeen = new Date();
      await device.save();
    } else {
      console.warn(`Device not registered: ${deviceId}`);
    }

    const measurement = await Measurement.create({
      deviceId: deviceId.trim(),
      batch: batchId,
      timestamp,
      temperature,
      humidity,
      source,
      outOfRange,
    });

    console.log('Measurement saved:', measurement._id);

    if (!batch) return;

    if (temperature > batch.tempMax) {
      await createThresholdAlert({
        type: 'TEMP_HIGH',
        deviceId,
        batchId,
        value: temperature,
        message: `Temperature is above the maximum limit: ${temperature}°C`,
      });
    }

    if (temperature < batch.tempMin) {
      await createThresholdAlert({
        type: 'TEMP_LOW',
        deviceId,
        batchId,
        value: temperature,
        message: `Temperature is below the minimum limit: ${temperature}°C`,
      });
    }

    if (humidity > batch.humidityMax) {
      await createThresholdAlert({
        type: 'HUMIDITY_HIGH',
        deviceId,
        batchId,
        value: humidity,
        message: `Humidity is above the maximum limit: ${humidity}%`,
      });
    }

    if (humidity < batch.humidityMin) {
      await createThresholdAlert({
        type: 'HUMIDITY_LOW',
        deviceId,
        batchId,
        value: humidity,
        message: `Humidity is below the minimum limit: ${humidity}%`,
      });
    }

    if (
      previousMeasurement &&
      previousMeasurement.outOfRange &&
      String(previousMeasurement.batch) === String(batchId)
    ) {
      const elapsedSeconds =
        (timestamp.getTime() -
          previousMeasurement.timestamp.getTime()) / 1000;

      if (
        elapsedSeconds > 0 &&
        elapsedSeconds <= MAX_GAP_SECONDS
      ) {
        batch.outOfRangeMinutes += elapsedSeconds / 60;
      }
    }

    const wasConforme = batch.verdict !== 'non_conforme';

    if (
      batch.outOfRangeMinutes >= batch.maxOutOfRangeMinutes
    ) {
      batch.verdict = 'non_conforme';
    } else if (batch.status === 'closed') {
      batch.verdict = 'conforme';
    } else {
      batch.verdict = 'en_cours';
    }

    await batch.save();

    if (
      wasConforme &&
      batch.verdict === 'non_conforme'
    ) {
      await createAlert({
        type: 'BATCH_NON_CONFORME',
        deviceId,
        batchId,
        value: batch.outOfRangeMinutes,
        message: `Batch ${batch.code} is non-compliant`,
        severity: 'critical',
      });
    }

    console.log('Batch duration:', batch.outOfRangeMinutes);
    console.log('Batch verdict:', batch.verdict);

  } catch (error) {
    console.error('Measurement processing error:', error.message);
  }
}

module.exports = { handleMeasurement };
