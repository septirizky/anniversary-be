import mongoose from 'mongoose';
import { AppError } from '../../middleware/errorHandler.js';
import { Character } from '../../models/Character.js';
import { Participant } from '../../models/Participant.js';

// The invitee and their +1 share one character (owned by the invitee, attendeeIndex 0).
// Either guest can change it; the change applies to both and the old one is released.
export async function selectOwnCharacter(req, res, next) {
  const session = await mongoose.startSession();
  let selected;
  try {
    await session.withTransaction(async () => {
      const participant = await Participant.findOne({ _id: req.participant._id, status: 'ACTIVE' }).session(session);
      if (!participant) throw new AppError(404, 'PARTICIPANT_NOT_FOUND', 'Participant not found');

      if (participant.characterId && String(participant.characterId) === req.body.characterId) {
        selected = await Character.findById(participant.characterId).session(session).lean();
        return;
      }

      const party = await Participant.find({ invitationId: participant.invitationId, status: 'ACTIVE' }).sort({ attendeeIndex: 1 }).session(session);
      const owner = party.find((member) => member.attendeeIndex === 0) || participant;
      const partyIds = party.map((member) => member._id);

      const character = await Character.findOneAndUpdate(
        { _id: req.body.characterId, isEnabled: true, assignedParticipantId: null },
        { $set: { assignedParticipantId: owner._id, assignedAt: new Date() } },
        { returnDocument: 'after', session },
      );
      if (!character) throw new AppError(409, 'CHARACTER_UNAVAILABLE', 'That character was just taken by another guest. Please choose another one.');

      // Release every character previously held by this party (incl. older data where the
      // +1 had a separate character), then point all of the party at the new one.
      const previousIds = [...new Set(party.map((member) => member.characterId).filter(Boolean).map(String))];
      if (previousIds.length) {
        await Character.updateMany(
          { _id: { $in: previousIds }, assignedParticipantId: { $in: partyIds } },
          { $set: { assignedParticipantId: null, assignedAt: null } },
          { session },
        );
      }
      await Participant.updateMany({ _id: { $in: partyIds } }, { $set: { characterId: character._id } }, { session });
      selected = character.toObject();
    });

    return res.json({
      success: true,
      data: { character: { id: String(selected._id), code: selected.code, name: selected.name, category: selected.category, assetKey: selected.assetKey || '' } },
      requestId: req.id,
    });
  } catch (error) {
    return next(error);
  } finally {
    await session.endSession();
  }
}
