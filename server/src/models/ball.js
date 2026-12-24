import mongoose from 'mongoose';

const scoreAfterSchema = new mongoose.Schema(
  {
    runs: { type: Number, required: true },
    wickets: { type: Number, required: true },
    legalBalls: { type: Number, required: true },
    overs: { type: String, required: true },
    runRate: { type: Number, required: true },
  },
  { _id: false }
);

const ballSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    seq: { type: Number, required: true },
    cycle: { type: Number, required: true },
    innings: { type: Number, required: true },
    over: { type: Number, required: true },
    ballInOver: { type: Number, required: true },
    striker: { type: String, required: true },
    bowler: { type: String, required: true },
    runsBat: { type: Number, required: true },
    extras: { type: Number, required: true },
    extraType: { type: String, default: null },
    wicket: { type: Boolean, required: true, default: false },
    scoreAfter: { type: scoreAfterSchema, required: true },
    commentary: { type: String, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });
ballSchema.index({ matchId: 1, cycle: 1 });

export const Ball = mongoose.model('Ball', ballSchema);
