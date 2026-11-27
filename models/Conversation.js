const mongoose = require('mongoose');

const conversationSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  messages: [{
    sender: {
      type: String,
      enum: ['user', 'ai'],
      required: true
    },
    text: {
      type: String,
      required: true
    },
    widget: {
      type: String, // e.g. "itinerary", "approval", or undefined
      required: false
    },
    // Payload for the widget. For widget === 'approval':
    // { action, payload, status: pending|processing|approved|rejected|failed, result }
    widgetData: {
      type: mongoose.Schema.Types.Mixed,
      required: false
    },
    createdAt: {
      type: Date,
      default: Date.now
    }
  }],
  createdAt: {
    type: Date,
    default: Date.now
  }
});

conversationSchema.set('toJSON', {
  virtuals: true,
  transform: (doc, ret) => {
    ret.id = ret._id;
    return ret;
  }
});

module.exports = mongoose.model('Conversation', conversationSchema);
