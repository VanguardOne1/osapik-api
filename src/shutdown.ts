export function registerShutdown(
  shutdown: () => Promise<void> | void
): { unregister(): void } {
  let closed = false;

  const run = async (signal: NodeJS.Signals) => {
    if (closed) {
      return;
    }

    closed = true;

    try {
      await shutdown();
      process.exit(0);
    } catch (error) {
      console.error(`Failed to shut down cleanly after ${signal}:`, error);
      process.exit(1);
    }
  };

  const onSigint = () => {
    void run("SIGINT");
  };

  const onSigterm = () => {
    void run("SIGTERM");
  };

  process.on("SIGINT", onSigint);
  process.on("SIGTERM", onSigterm);

  return {
    unregister() {
      process.off("SIGINT", onSigint);
      process.off("SIGTERM", onSigterm);
    }
  };
}
