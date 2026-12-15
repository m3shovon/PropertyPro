import mongoose from "mongoose";

const MONGODB_URI =
  process.env.MONGODB_URI ||
  (process.env.MONGODB_DB
    ? `mongodb://localhost:27017/${process.env.MONGODB_DB}`
    : "mongodb://localhost:27017/PropertyPro");

// Don't throw error in development if MongoDB is not available
if (!process.env.MONGODB_URI && process.env.NODE_ENV === "production") {
  throw new Error(
    "Please define the MONGODB_URI environment variable inside .env.local",
  );
}

let cached = global.mongoose;
const backgroundIndexTasks: Promise<unknown>[] = [];

if (!cached) {
  cached = global.mongoose = { conn: null, promise: null };
}

async function connectDB() {
  if (cached.conn) {
    return cached.conn;
  }

  if (!cached.promise) {
    const opts = {
      bufferCommands: false,
      maxPoolSize: 10, // Maintain up to 10 socket connections
      serverSelectionTimeoutMS: 30000, // Keep trying to send operations for 30 seconds
      socketTimeoutMS: 45000, // Close sockets after 45 seconds of inactivity
      connectTimeoutMS: 30000, // Give up initial connection after 30 seconds
      family: 4, // Use IPv4, skip trying IPv6
    };

    cached.promise = mongoose
      .connect(MONGODB_URI, opts)
      .then((mongoose) => {
        return mongoose;
      })
      .catch((error) => {
        console.error("❌ MongoDB connection failed:", error.message);
        cached.promise = null;
        throw error;
      });
  }

  try {
    cached.conn = await cached.promise;
  } catch (e) {
    cached.promise = null;
    console.error("❌ MongoDB connection error:", e);
    throw e;
  }

  // `next build` may connect while collecting page data, then close that
  // short-lived client before fire-and-forget index builds settle. Index
  // reconciliation belongs to the running application (and critical write
  // routes still await their own guards), not to the production compiler.
  if (process.env.NEXT_PHASE === "phase-production-build") {
    return cached.conn;
  }

  // Ensure the Payment collection's unique idempotency indexes (per-gateway
  // transaction refs) exist, and drop the retired rent-obligation uniqueness
  // key. These are the DB-level double-charge backstops. They were previously
  // created only lazily inside the payment-gateway routes, so a deployment
  // that recorded a non-gateway payment first had no protection.
  // ensurePaymentIndexes() is idempotent and self-guards to run its work once
  // per process, so calling it on every connect is effectively free.
  // Fire-and-forget: index builds must not add latency to (or fail)
  // request-path connections — the critical gateway routes still await it
  // themselves.
  backgroundIndexTasks.push(import("@/models/Payment")
    .then(({ ensurePaymentIndexes }) => ensurePaymentIndexes())
    .catch((error) => {
      console.error("Failed to ensure payment indexes on connect:", error);
    }));

  // Same treatment for the Invoice unique rent-period index — the DB-level
  // backstop against double-billing a lease's rent period.
  backgroundIndexTasks.push(import("@/models/Invoice")
    .then(({ ensureInvoiceIndexes }) => ensureInvoiceIndexes())
    .catch((error) => {
      console.error("Failed to ensure invoice indexes on connect:", error);
    }));

  // Human-readable lease numbers are user-facing identifiers and must remain
  // unique even when multiple app instances create leases concurrently.
  backgroundIndexTasks.push(import("@/models/Lease")
    .then(({ ensureLeaseIndexes }) => ensureLeaseIndexes())
    .catch((error) => {
      console.error("Failed to ensure lease indexes on connect:", error);
    }));

  // A Payment can have only one full-refund movement. Refund callers await
  // this index as well; the background build makes it ready before first use.
  backgroundIndexTasks.push(import("@/models/PaymentRefund")
    .then(({ ensurePaymentRefundIndexes }) => ensurePaymentRefundIndexes())
    .catch((error) => {
      console.error(
        "Failed to ensure payment refund indexes on connect:",
        error,
      );
    }));

  backgroundIndexTasks.push(import("@/models/SecurityDeposit")
    .then(({ ensureSecurityDepositIndexes }) => ensureSecurityDepositIndexes())
    .catch((error) => {
      console.error(
        "Failed to ensure security deposit indexes on connect:",
        error,
      );
    }));

  return cached.conn;
}

export default connectDB;

/** Scripts that close the shared connection must let background index builds finish first. */
export async function waitForDatabaseIndexes(): Promise<void> {
  await Promise.allSettled(backgroundIndexTasks);
}

// Export alias for compatibility
export { connectDB as connectToDatabase };

/**
 * Safe connection that doesn't throw errors in development
 */
export async function connectDBSafe() {
  try {
    return await connectDB();
  } catch (error) {
    console.warn(
      "⚠️ MongoDB connection failed, running in offline mode:",
      error instanceof Error ? error.message : String(error),
    );
    return null;
  }
}

/**
 * Disconnect from MongoDB
 * Useful for testing or graceful shutdowns
 */
export async function disconnectDB() {
  if (cached.conn) {
    await mongoose.disconnect();
    cached.conn = null;
    cached.promise = null;
  }
}

/**
 * Check if MongoDB is connected
 */
export function isConnected(): boolean {
  return mongoose.connection.readyState === 1;
}

/**
 * Get connection status
 */
export function getConnectionStatus(): string {
  const states = {
    0: "disconnected",
    1: "connected",
    2: "connecting",
    3: "disconnecting",
  };
  return (
    states[mongoose.connection.readyState as keyof typeof states] || "unknown"
  );
}

// Handle connection events
mongoose.connection.on("connected", () => {});

mongoose.connection.on("error", (err) => {
  console.error("🔴 Mongoose connection error:", err);
});

mongoose.connection.on("disconnected", () => {});

// Handle process termination
process.on("SIGINT", async () => {
  await mongoose.connection.close();

  process.exit(0);
});
