const fs = require('fs');
const path = require('path');
const Alexa = require(path.join(__dirname, 'alexa', 'node_modules', 'alexa-remote2'));

const ROOT_DIR = path.join(__dirname, '..');
const alexa = new Alexa();
const COOKIE_FILE = path.join(__dirname, 'alexa', 'cookie_data.json');
const saved = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
const QUEUE_FILE = path.join(ROOT_DIR, 'failed_alexa_conversations.jsonl');
const LOG_FILE = path.join(ROOT_DIR, 'all_alexa_conversations.jsonl');
const MUSIC_STATE_FILE = path.join(ROOT_DIR, '.music_playing');

let lastTimestamp = Date.now();

alexa.on('cookie', (cookie, csrf, macDms) => {
    const data = { cookie: alexa.cookieData || cookie, csrf, macDms };
    fs.writeFileSync(COOKIE_FILE, JSON.stringify(data, null, 2));
});

// Don't clear queue on start — preserve history for debugging
alexa.init({
    cookie: saved.cookie, macDms: saved.macDms, formerRegistrationData: saved.cookie,
    proxyOnly: false, bluetooth: false, useWsMqtt: false,
    alexaServiceHost: 'layla.amazon.de', amazonPage: 'amazon.de',
    logger: false, cookieRefreshInterval: 3 * 24 * 60 * 60 * 1000, // 3 days
}, function (err) {
    if (err) { console.error('Init error:', err.message); process.exit(1); }
    console.log('Poller running. Writing to', QUEUE_FILE);

    function poll() {
        alexa.getCustomerHistoryRecords({}, (err, res) => {
            if (err) { console.error('Fehler bei Abfrage:', err.message || err); return; }
            const records = Array.isArray(res) ? res : [];
            const newOnes = records.filter(r => r.creationTimestamp > lastTimestamp).reverse();
            for (const r of newOnes) {
                lastTimestamp = r.creationTimestamp;
                const serial = r.deviceSerialNumber || (r.recordKey || '').split('#')[3] || '';
                const deviceName = alexa.find(serial)?.accountName || serial;
                const user = (r.description?.summary || '').trim();
                // Log all commands
                const logEntry = {
                    timestamp: r.creationTimestamp,
                    time: new Date(r.creationTimestamp).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin' }),
                    user,
                    alexaResponse: r.alexaResponse || '',
                    device: deviceName,
                    serial,
                };
                fs.appendFileSync(LOG_FILE, JSON.stringify(logEntry) + '\n');
                // If Alexa gave a real response (not a failure/deflection), skip Claude
                const resp = (r.alexaResponse || '').trim();
                const respLower = resp.toLowerCase();
                const userLower = user.toLowerCase();
                const failurePatterns = [
                    "tut mir leid", "entschuldigung", "leider",
                    "weiß ich nicht", "ich weiß nicht", "weiß nicht, wie",
                    "dabei helfen kann", "nicht helfen",
                    "ich bin mir nicht sicher", "ich verstehe nicht", "nicht verstanden",
                    "kann ich nicht", "ich konnte", "ich habe keine",
                    "wird nicht unterstützt", "darauf habe ich keine antwort", "nicht einordnen", "das konnte ich nicht"
                ];
                // const failurePatterns = [
                //     "sorry", "i'm not sure", "i'm not quite sure",
                //     "i don't know", "i don't understand", "i don't have",
                //     "hmm", "i couldn't", "i can't", "i wasn't able",
                //     "i'm having trouble", "i didn't find",
                //     "that's not supported", "not supported yet",
                //     "to control a video device", "you need to connect",
                //     "i can not", "i cannot", "i'm unable",
                //     "go to the alexa app", "manage your video skills",
                //     "enabled video skills", "what are you looking for",
                //     "i'm not sure what went wrong"
                // ];

                const alexaTriedPatterns = [
                    "nicht finden", "nichts gefunden", "habe ich nicht gefunden",
                    "auf spotify", "auf amazon music"
                ];
                // Alexa tried a music service and failed — don't retry, it won't help
                // const alexaTriedPatterns = [
                //     "i can't find the song", "i can't find songs by",
                //     "i can't find the album", "i can't find the playlist",
                //     "i can't find that on spotify", "i can't find that on amazon",
                //     "i didn't find anything called"
                // ];
                const alexaTried = alexaTriedPatterns.some(p => respLower.includes(p));
                const isFailure = !resp || failurePatterns.some(p => respLower.includes(p));
                // Track music playing state
                const musicStartPatterns = ["spotify", "amazon music", "apple music", "zufallswiedergabe", "fortgesetzt"];
                const musicStopPatterns = ["gestoppt", "angehalten", "pausiert"];
                // Any response mentioning music service = music is playing (unless it's a failure)
                // const musicStartPatterns = ["spotify", "amazon music", "apple music", "shuffling", "resuming"];
                // const musicStopPatterns = ["stopped", "music stopped", "paused"];
                const isMusicFailure = alexaTried || failurePatterns.some(p => respLower.includes(p));
                if (resp && !isMusicFailure && musicStartPatterns.some(p => respLower.includes(p))) {
                    fs.writeFileSync(MUSIC_STATE_FILE, Date.now().toString());
                }
                if (userLower && (userLower === 'stop' || userLower === 'pause' || musicStopPatterns.some(p => respLower.includes(p)))) {
                    try { fs.unlinkSync(MUSIC_STATE_FILE); } catch { }
                }

                if (alexaTried || (resp && !isFailure)) {
                    console.log(`[${logEntry.time}] ALEXA> ${user} → ${resp.substring(0, 60)}`);
                    continue;
                }
                // Alexa didn't understand — queue for Claude
                // Skip empty/junk commands (transcription artifacts)
                if (!user || user.replace(/[\s,.\-!?]/g, '').length < 2) continue;
                const entry = {
                    timestamp: r.creationTimestamp,
                    time: new Date(r.creationTimestamp).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin' }),
                    command: user,
                    alexaResponse: resp,
                    device: deviceName,
                    serial,
                };
                fs.appendFileSync(QUEUE_FILE, JSON.stringify(entry) + '\n');
                console.log(`[${logEntry.time}] CLAUDE> ${user}`);
            }
        });
    }

    setInterval(poll, 2000);
});
