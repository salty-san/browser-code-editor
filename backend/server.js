const express = require("express");
const cors = require("cors");
const { exec } = require("child_process");
const { v4: uuidv4 } = require("uuid");
const fs = require("fs");
const path = require("path");
const os = require("os");

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

// Temp dir for code files
const TMP_DIR = path.join(os.tmpdir(), "code-editor");
if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });

const LANGUAGE_CONFIG = {
  python: {
    extension: "py",
    command: (file) => `python3 "${file}"`,
  },
  javascript: {
    extension: "js",
    command: (file) => `node "${file}"`,
  },
  java: {
    extension: "java",
    // Java needs class name = filename; we wrap in a generic Runner class
    command: (file) => {
      const dir = path.dirname(file);
      return `cd "${dir}" && javac "${file}" && java Main`;
    },
    // Wrap code in a Main class if not already
    wrap: (code) => {
      if (code.includes("class Main")) return code;
      return `public class Main {\n  public static void main(String[] args) {\n    ${code
        .split("\n")
        .join("\n    ")}\n  }\n}`;
    },
  },
  c: {
    extension: "c",
    command: (file) => {
      const out = file.replace(".c", "");
      return `gcc "${file}" -o "${out}" && "${out}"`;
    },
  },
};

app.post("/api/execute", (req, res) => {
  const { code, language } = req.body;

  if (!code || !language) {
    return res.status(400).json({ error: "Code and language are required." });
  }

  const config = LANGUAGE_CONFIG[language];
  if (!config) {
    return res.status(400).json({ error: `Language '${language}' not supported.` });
  }

  const id = uuidv4();
  let finalCode = code;
  if (config.wrap) finalCode = config.wrap(code);

  // For Java, filename must match class name
  const filename =
    language === "java"
      ? `Main.${config.extension}`
      : `code_${id}.${config.extension}`;
  const filepath = path.join(TMP_DIR, filename);

  fs.writeFileSync(filepath, finalCode);

  const command = config.command(filepath);
  const startTime = Date.now();

  exec(command, { timeout: 10000 }, (error, stdout, stderr) => {
    const execTime = Date.now() - startTime;

    // Cleanup
    try {
      fs.unlinkSync(filepath);
      if (language === "java") {
        const classFile = filepath.replace(".java", ".class");
        if (fs.existsSync(classFile)) fs.unlinkSync(classFile);
      }
      if (language === "c") {
        const outFile = filepath.replace(".c", "");
        if (fs.existsSync(outFile)) fs.unlinkSync(outFile);
      }
    } catch (_) {}

    if (error && error.killed) {
      return res.json({ output: "", error: "Execution timed out (10s limit).", execTime });
    }

    res.json({
      output: stdout || "",
      error: stderr || (error ? error.message : ""),
      execTime,
    });
  });
});

app.get("/api/health", (req, res) => {
  res.json({ status: "ok", uptime: process.uptime() });
});

app.listen(PORT, () => {
  console.log(`Code Editor backend running on http://localhost:${PORT}`);
});
