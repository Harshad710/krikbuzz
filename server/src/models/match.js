import mongoose from 'mongoose';

const teamSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    players: { type: [String], required: true },
    bowlers: { type: [String], required: true },
  },
  { _id: false }
);

const matchSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    teams: { type: [teamSchema], required: true },
    cycle: { type: Number, required: true, default: 1 },
    innings: { type: Number, required: true, default: 1 },
    lastSeq: { type: Number, required: true, default: 0 },
    state: { type: mongoose.Schema.Types.Mixed, required: true },
  },
  { timestamps: true }
);

export const Match = mongoose.model('Match', matchSchema);
