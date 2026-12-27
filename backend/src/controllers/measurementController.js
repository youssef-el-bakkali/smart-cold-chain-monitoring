
const Measurement = require('../models/Measurement');
const mongoose = require('mongoose');
const {
  getAllowedDeviceIds,
  denyAccess,
  isInvalidFilter,
} = require('../utils/deviceAccess');

const getMeasurements = async (req, res) => {
  try {
    const { deviceId, batchId, limit = 100 } = req.query;

    if ([deviceId, batchId].some(isInvalidFilter)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid filter',
      });
    }

    if (batchId && !mongoose.isValidObjectId(batchId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid batchId',
      });
    }

    const filter = {};

    if (deviceId) {
      filter.deviceId = deviceId;
    }

    if (batchId) {
      filter.batch = batchId;
    }

    const safeLimit = Math.min(
      Math.max(Number.parseInt(limit, 10) || 100, 1),
      500
    );

    const allowedIds = await getAllowedDeviceIds(req.user);
    if (allowedIds) {
      if (deviceId && !allowedIds.includes(deviceId)) {
        return denyAccess(req, res);
      }
      if (!deviceId) filter.deviceId = { $in: allowedIds };
    }

    const measurements = await Measurement.find(filter)
      .sort({ timestamp: -1 })
      .limit(safeLimit)
      .populate('batch', 'code productName');

    res.status(200).json({
      success: true,
      count: measurements.length,
      data: measurements,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Error retrieving measurements',
      error: error.message,
    });
  }
};

const getDeviceMeasurements = async (req, res) => {
  try {
    const { deviceId } = req.params;

    const allowedIds = await getAllowedDeviceIds(req.user);
    if (allowedIds && !allowedIds.includes(deviceId)) {
      return denyAccess(req, res);
    }

    const measurements = await Measurement.find({ deviceId })
      .sort({ timestamp: -1 })
      .limit(100);

    res.status(200).json({
      success: true,
      count: measurements.length,
      data: measurements,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Error retrieving device measurements',
      error: error.message,
    });
  }
};

const getMeasurementStats = async (req, res) => {
  try {
    const { deviceId, batchId } = req.query;

    if ([deviceId, batchId].some(isInvalidFilter)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid filter',
      });
    }

    const match = {};

    if (deviceId) {
      match.deviceId = deviceId;
    }

    if (batchId) {
      if (!mongoose.Types.ObjectId.isValid(batchId)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid batchId',
        });
      }

      match.batch = new mongoose.Types.ObjectId(batchId);
    }

    const allowedIds = await getAllowedDeviceIds(req.user);
    if (allowedIds) {
      if (deviceId && !allowedIds.includes(deviceId)) {
        return denyAccess(req, res);
      }
      if (!deviceId) match.deviceId = { $in: allowedIds };
    }

    const statistics = await Measurement.aggregate([
      {
        $match: match,
      },
      {
        $group: {
          _id: '$deviceId',
          totalMeasurements: {
            $sum: 1,
          },
          averageTemperature: {
            $avg: '$temperature',
          },
          averageHumidity: {
            $avg: '$humidity',
          },
          outOfRangeCount: {
            $sum: {
              $cond: [
                { $eq: ['$outOfRange', true] },
                1,
                0,
              ],
            },
          },
        },
      },
      {
        $project: {
          _id: 0,
          deviceId: '$_id',
          totalMeasurements: 1,
          averageTemperature: 1,
          averageHumidity: 1,
          outOfRangeCount: 1,
        },
      },
      {
        $sort: {
          deviceId: 1,
        },
      },
    ]);

    return res.status(200).json({
      success: true,
      count: statistics.length,
      data: statistics,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Error calculating measurement statistics',
      error: error.message,
    });
  }
};

module.exports = {
  getMeasurements,
  getDeviceMeasurements,
  getMeasurementStats,
};


