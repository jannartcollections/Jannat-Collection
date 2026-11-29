import '../config/env.js';
import mongoose from 'mongoose';
import User from '../models/User.js';
import connectDB from '../config/db.js';

const apply = process.argv.includes('--apply');

const clearBase64Avatars = async () => {
  try {
    await connectDB();
    const filter = { avatar: /^data:/ };
    const count = await User.countDocuments(filter);
    console.log(`Found ${count} user avatar(s) stored as data URLs.`);

    if (apply && count > 0) {
      const result = await User.updateMany(filter, { $set: { avatar: '' } });
      console.log(`Cleared ${result.modifiedCount} base64 avatar(s).`);
    } else if (!apply) {
      console.log('Dry run only. Re-run with --apply to clear these avatars.');
    }
  } finally {
    await mongoose.disconnect();
  }
};

clearBase64Avatars().catch((error) => {
  console.error('Avatar cleanup failed:', error);
  process.exitCode = 1;
});
