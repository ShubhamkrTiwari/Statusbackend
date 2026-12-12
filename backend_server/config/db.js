const mongoose = require('mongoose');

async function connectDB() {
  const uri = process.env.MONGO_URI;
  if (!uri) {
    throw new Error('MONGO_URI is required to connect to MongoDB');
  }

  await mongoose.connect(uri, {
    dbName: process.env.DB_NAME || undefined
  });
  console.log('Connected to MongoDB');
}

module.exports = connectDB;
