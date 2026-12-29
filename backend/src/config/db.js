import mongoose from "mongoose";

const cached = globalThis.__smartqrMongo || (globalThis.__smartqrMongo = { conn: null, promise: null, hooked: false });

export async function connectDB() {
  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is required");
  }
  const state = mongoose.connection.readyState;
  if (state === 1) {
    return mongoose.connection;
  }
  // Clear stale resolved/errored promises if Mongoose dropped its connection.
  if (state === 0 || state === 3) {
    cached.conn = null;
    cached.promise = null;
  }
  if (!cached.hooked) {
    cached.hooked = true;
    const clearCached = () => {
      cached.conn = null;
      cached.promise = null;
    };
    mongoose.connection.on("disconnected", clearCached);
    mongoose.connection.on("close", clearCached);
    mongoose.connection.on("error", clearCached);
  }
  if (!cached.promise) {
    cached.promise = mongoose
      .connect(process.env.MONGODB_URI, {
        maxPoolSize: 10,
        serverSelectionTimeoutMS: 7000,
        socketTimeoutMS: 30000
      })
      .then((m) => {
        cached.conn = m.connection;
        console.log("MongoDB connected");
        return cached.conn;
      })
      .catch((err) => {
        cached.promise = null;
        throw err;
      });
  }
  return cached.promise;
}

export async function ensureDB(_req, _res, next) {
  await connectDB();
  next();
}
