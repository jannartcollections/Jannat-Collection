import mongoose from 'mongoose';
import { setDbAvailable } from '../services/dataService.js';

const connectDB = async () => {
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) {
    setDbAvailable(false);
    throw new Error('MONGODB_URI is required');
  }

  await mongoose.connect(mongoUri);
  setDbAvailable(true);
  console.log('MongoDB connected successfully');
};

export default connectDB;
