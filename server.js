const express = require("express");
const os = require("os");
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

app.get("/", (req, res) => {
  res.json({
    message: process.env.APP_MESSAGE || "Hello",
    pod: os.hostname(),
    version: "1.1",
  });
});

app.get("/health", (req, res) => res.send("ok"));

const server = app.listen(PORT, () => console.log(`Running on ${PORT}`));

// Pod বন্ধ করার সময় Kubernetes SIGTERM পাঠায়
process.on("SIGTERM", () => server.close(() => process.exit(0)));