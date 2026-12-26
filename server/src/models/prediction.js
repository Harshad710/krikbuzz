import mongoose from 'mongoose';

const predictionSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    cycle: { type: Number, required: true },
    innings: { type: Number, enum: [1, 2], required: true },
    over: { type: Number, min: 1, max: 20, required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    bucket: { type: String, enum: ['0-5', '6-10', '11+'], required: true },
    points: { type: Number, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

predictionSchema.index(
  { matchId: 1, cycle: 1, innings: 1, over: 1, userId: 1 },
  { unique: true }
);
predictionSchema.index({ matchId: 1, points: 1, cycle: 1, innings: 1, over: 1 });

export const Prediction = mongoose.model('Prediction', predictionSchema);
