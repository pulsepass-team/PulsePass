// Local / VPS entry point: `npm start`
const app = require("./src/app");
const db = require("./src/db");

const PORT = Number(process.env.PORT || 3000);

db.ready()
  .then(() => {
    app.listen(PORT, () => console.log(`PulsePass running on http://localhost:${PORT}`));
  })
  .catch((err) => {
    console.error("Could not start database:", err);
    process.exit(1);
  });
