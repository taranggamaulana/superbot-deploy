const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, downloadContentFromMessage } = require('@whiskeysockets/baileys');
const { Boom } = require('@hapi/boom');
const qrcode = require('qrcode-terminal');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const moment = require('moment-timezone');
const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);
const ffmpegStatic = require('ffmpeg-static');

// ================= KONFIGURASI =================
const prefix = '.';
const ownerNumbers = [
    '6288294681259',               // nomor biasa
    '6288294681259@s.whatsapp.net',
    '193449689129039',              // LID
    '193449689129039@lid'
];
const botName = 'SuperBot';
const rateLimit = 5;

// Path FFmpeg dari hasil where ffmpeg di laptop ACER
const FFMPEG_PATH = 'C:\\Users\\ACER\\AppData\\Local\\Microsoft\\WinGet\\Packages\\yt-dlp.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-N-124716-g054dffd133-win64-gpl\\bin\\ffmpeg.exe';
const PIXABAY_API_KEY = '54806381-2b239292e147b2fc271d4e6aa';
const HF_API_TOKEN = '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';

// ================= DATABASE =================
let db = { replies: {}, schedules: [] };
const dbFile = path.join(__dirname, 'database.json');
if (fs.existsSync(dbFile)) {
    try { db = JSON.parse(fs.readFileSync(dbFile)); } catch(e) {}
}
function saveDB() { fs.writeFileSync(dbFile, JSON.stringify(db, null, 2)); }

// ================= ANTI SPAM =================
const spamMap = new Map();

// ================= QUOTES =================
const quotes = [
    "✨ Hari ini adalah kesempatan baru untuk jadi lebih baik.",
    "💪 Jangan takut gagal, takutlah untuk tidak mencoba.",
    "🌟 Percayalah pada proses, hasil akan mengikuti.",
    "🧠 Bekerja keras dalam diam, biarkan kesuksesanmu yang berbicara.",
    "🎯 Konsistensi lebih penting daripada intensitas.",
    "📚 Belajar dari masa lalu, hidup untuk masa kini, berharap untuk masa depan.",
    "😊 Senyum adalah cara termudah untuk mencerahkan harimu.",
    "🚀 Bermimpilah besar, karena mimpi adalah awal dari segalanya."
];

// ================= FUNGSI OWNER CHECK =================
function isOwner(sender) {
    if (!sender) return false;
    return ownerNumbers.some(owner => 
        sender === owner || 
        sender.split('@')[0] === owner.split('@')[0] ||
        sender.includes(owner) ||
        owner.includes(sender)
    );
}

// ================= SCHEDULER =================
function startScheduler(sock) {
    setInterval(() => {
        const now = moment();
        const remaining = [];
        for (const task of db.schedules) {
            if (now.isSameOrAfter(moment(task.time))) {
                console.log(`Jalankan tugas: ${task.id}`);
                if (task.type === 'text') {
                    sock.sendMessage(task.target, { text: task.payload }).catch(console.error);
                } else if (task.type === 'audio' && task.url) {
                    axios({ url: task.url, responseType: 'arraybuffer' })
                        .then(res => sock.sendMessage(task.target, { audio: Buffer.from(res.data), mimetype: 'audio/mp4', ptt: false }))
                        .catch(console.error);
                }
            } else {
                remaining.push(task);
            }
        }
        if (remaining.length !== db.schedules.length) {
            db.schedules = remaining;
            saveDB();
        }
    }, 30000);
}


// ================= STIKER TEKS (QUOTE) dengan SHARP =================
const sharp = require('sharp');

async function createTextSticker(text) {
    const width = 512;
    const height = 512;
    // Escape teks untuk SVG
    const safeText = text.replace(/[&<>]/g, function(m) {
        if (m === '&') return '&amp;';
        if (m === '<') return '&lt;';
        if (m === '>') return '&gt;';
        return m;
    });
    // Buat SVG
    const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
        <rect width="100%" height="100%" fill="white"/>
        <text x="50%" y="50%" font-size="48" font-family="Arial, sans-serif" font-weight="bold" fill="black" text-anchor="middle" dominant-baseline="middle">
            ${safeText}
        </text>
    </svg>`;
    // Konversi SVG -> PNG -> WebP
    const pngBuffer = await sharp(Buffer.from(svg)).png().toBuffer();
    const webpBuffer = await sharp(pngBuffer).webp().toBuffer();
    return webpBuffer;
}



// ================= MAIN BOT =================
async function startBot() {
    const { state, saveCreds } = await useMultiFileAuthState('auth_info');
    const sock = makeWASocket({
        auth: state,
        printQRInTerminal: true,
        browser: ['Windows', 'Chrome', '1.0.0'],
        syncFullHistory: false,
        markOnlineOnConnect: false
    });

    sock.ev.on('connection.update', (update) => {
        const { connection, lastDisconnect, qr } = update;
        if (qr) {
            qrcode.generate(qr, { small: true });
            console.log('📱 Scan QR code di atas dengan WhatsApp');
        }
        if (connection === 'open') {
            console.log(`✅ ${botName} berhasil terhubung!`);
            startScheduler(sock);
        }
        if (connection === 'close') {
            const shouldReconnect = (lastDisconnect.error instanceof Boom)
                ? lastDisconnect.error.output.statusCode !== DisconnectReason.loggedOut
                : true;
            if (shouldReconnect) {
                console.log('Koneksi putus, mencoba ulang...');
                setTimeout(() => startBot(), 5000);
            }
        }
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('messages.upsert', async ({ messages }) => {
        const msg = messages[0];
        if (!msg.message || msg.key.fromMe) return;
        const from = msg.key.remoteJid;
        const isGroup = from.endsWith('@g.us');
        const sender = isGroup ? msg.key.participant : from;
        let body = '';
        if (msg.message.conversation) body = msg.message.conversation;
        else if (msg.message.extendedTextMessage) body = msg.message.extendedTextMessage.text;
        else if (msg.message.imageMessage) body = msg.message.imageMessage.caption || '';
        else if (msg.message.videoMessage) body = msg.message.videoMessage.caption || '';

        // Anti link grup
        if (isGroup && body.includes('chat.whatsapp.com/')) {
            await sock.sendMessage(from, { delete: msg.key });
            await sock.sendMessage(from, { text: '⚠️ Link grup dilarang!' });
            return;
        }

        // Auto reply (tanpa prefix)
        if (!body.startsWith(prefix)) {
            const lower = body.toLowerCase().trim();
            if (db.replies[lower]) {
                await sock.sendMessage(from, { text: db.replies[lower] }, { quoted: msg });
            }
            return;
        }

        // Anti spam
        const now = Date.now();
        if (!spamMap.has(sender)) spamMap.set(sender, []);
        let timestamps = spamMap.get(sender).filter(ts => now - ts < 10000);
        if (timestamps.length >= rateLimit) {
            await sock.sendMessage(from, { text: '⚠️ Slow down! Maks 5 perintah per 10 detik.' }, { quoted: msg });
            return;
        }
        timestamps.push(now);
        spamMap.set(sender, timestamps);

        const args = body.slice(prefix.length).trim().split(/ +/);
        const cmd = args.shift().toLowerCase();
        const reply = async (text) => await sock.sendMessage(from, { text }, { quoted: msg });
        const owner = isOwner(sender);

        switch (cmd) {
            case 'menu':
                await reply(`🤖 *${botName}* - Fitur Lengkap

🎵 *Audio*
• ${prefix}audio <target> <url/file> [caption]
• ${prefix}sendtochannel <channelID> <url> [caption]

📥 *Downloader*
• ${prefix}ytmp3 <url>
• ${prefix}ytmp4 <url>
• ${prefix}tiktok <url>
• ${prefix}fb <url>
• ${prefix}twitter <url>
• ${prefix}image <kata kunci> - cari gambar di web
• ${prefix}draw <deskripsi> - gambar dari AI (beta)

🖼️ *Sticker*
• ${prefix}sticker (reply ke gambar/video)
• ${prefix}qstiker <teks> - buat stiker kata motivasi

⚙️ *Auto Reply*
• ${prefix}setreply kata | balasan
• ${prefix}listreply
• ${prefix}delreply kata

⏰ *Jadwal*
• ${prefix}schedule YYYY-MM-DD HH:MM | pesan
• ${prefix}scheduleaudio waktu | target | url
• ${prefix}showschedules
• ${prefix}cancelschedule id

ℹ️ *Info*
• ${prefix}info
• ${prefix}jam
• ${prefix}quote
• ${prefix}short <url>
• ${prefix}ai <pesan> - tanya AI (gratis)

👑 *Owner*
• ${prefix}broadcast <pesan>
• ${prefix}sendchannel <channelID> <pesan>
• ${prefix}react <emoji> (reply ke pesan)`);
                break;

            case 'quote':
                await reply(`📖 *Quote*\n\n${quotes[Math.floor(Math.random() * quotes.length)]}`);
                break;

            case 'ai':
                if (!args.length) return reply('❌ Masukkan pertanyaan untuk AI');
                const prompt = args.join(' ');
                await reply('⏳ Bertanya pada AI...');
                try {
                    const jsllm7 = require('jsllm7');
                    const jawaban = await jsllm7(prompt);
                    await reply(`🤖 *AI:*\n${jawaban}`);
                } catch (err) {
                    console.error(err);
                    reply('❌ Gagal memanggil AI');
                }
                break;

const cheerio = require('cheerio'); // Tambahkan di bagian atas file index.js, setelah const axios

// ... di dalam switch (cmd)


            case 'image':
                if (!args.length) return reply('❌ Masukkan kata kunci gambar. Contoh: .image kucing');
                await reply('🔍 Mencari gambar...');
                try {
                    const query = encodeURIComponent(args.join(' '));
                    const url = `https://pixabay.com/api/?key=${PIXABAY_API_KEY}&q=${query}&image_type=photo&per_page=3&safesearch=true`;
                    const res = await axios.get(url);
                    if (res.data.hits && res.data.hits.length > 0) {
                        const imgUrl = res.data.hits[0].webformatURL;
                        const imgBuffer = await axios.get(imgUrl, { responseType: 'arraybuffer' });
                        await sock.sendMessage(from, { image: Buffer.from(imgBuffer.data), caption: `📷 ${args.join(' ')}` });
                    } else {
                        throw new Error('Tidak ada gambar');
                    }
                } catch (err) {
                    console.error(err);
                    reply('❌ Gagal mencari gambar. Coba kata kunci lain.');
                }
                break; 

            case 'draw':
                if (!args.length) return reply('❌ Masukkan deskripsi gambar. Contoh: .draw pemandangan');
                await reply('🎨 AI sedang menggambar... (bisa 10-20 detik)');
                try {
                    const prompt = args.join(' ');
                    const model = 'stabilityai/stable-diffusion-2-1';
                    const response = await axios.post(
                        `https://api-inference.huggingface.co/models/${model}`,
                        { inputs: prompt },
                        {
                            headers: { Authorization: `Bearer ${HF_API_TOKEN}` },
                            responseType: 'arraybuffer'
                        }
                    );
                    await sock.sendMessage(from, { image: Buffer.from(response.data), caption: `✨ Hasil AI: ${prompt}` });
                } catch (err) {
                    console.error(err);
                    reply('❌ Gagal membuat gambar. Coba deskripsi lain atau tunggu beberapa saat.');
                }
                break;

            case 'jam':
                await reply(`🕐 *Waktu*\n\n${moment().format('dddd, DD MMMM YYYY HH:mm:ss')}`);
                break;

            case 'short':
                if (!args[0]) return reply('❌ Masukkan URL');
                try {
                    const short = await axios.get(`https://tinyurl.com/api-create.php?url=${encodeURIComponent(args[0])}`);
                    await reply(`🔗 *Shortlink:*\n${short.data}`);
                } catch { reply('❌ Gagal buat shortlink'); }
                break;

            case 'qstiker':
                if (!args.length) return reply('❌ Masukkan teks untuk stiker');
                const stickerText = args.join(' ');
                if (stickerText.length > 200) return reply('❌ Teks terlalu panjang (maks 200 karakter)');
                await reply('⏳ Membuat stiker...');
                try {
                    const stickerBuffer = await createTextSticker(stickerText);
                    await sock.sendMessage(from, { sticker: stickerBuffer }, { quoted: msg });
                    await reply('✅ Stiker quote terkirim!');
                } catch (err) {
                    console.error(err);
                    reply('❌ Gagal buat stiker teks');
                }
                break; 

            case 'react':
                if (!msg.message?.extendedTextMessage?.contextInfo?.quotedMessage) return reply('❌ Reply ke pesan');
                const emoji = args.join(' ') || '👍';
                const key = {
                    remoteJid: from,
                    id: msg.message.extendedTextMessage.contextInfo.stanzaId,
                    participant: isGroup ? msg.message.extendedTextMessage.contextInfo.participant : undefined
                };
                await sock.sendMessage(from, { react: { text: emoji, key } });
                await reply(`✅ React ${emoji} berhasil!`);
                break;

            case 'sendchannel':
                if (!owner) return reply('❌ Hanya owner');
                if (args.length < 2) return reply(`❌ ${prefix}sendchannel <channelID> <pesan>`);
                let ch = args[0];
                let txt = args.slice(1).join(' ');
                if (!ch.includes('@')) ch = `${ch}@newsletter`;
                try {
                    await sock.sendMessage(ch, { text: txt });
                    await reply('✅ Teks terkirim ke channel!');
                } catch { reply('❌ Gagal kirim ke channel'); }
                break;

            case 'broadcast':
                if (!owner) return reply('❌ Hanya owner');
                const bc = args.join(' ');
                if (!bc) return reply('❌ Pesan kosong');
                await sock.sendMessage(from, { text: `📢 *BROADCAST*\n${bc}` });
                await reply('✅ Broadcast terkirim (demo). Untuk massal perlu implementasi lebih lanjut.');
                break;


            case 'fb':
                if (!args[0]) return reply('❌ Masukkan URL Facebook');
                await reply('⏳ Mengunduh video Facebook...');
                try {
                    // Menggunakan API alternatif (snapsave.app)
                    const apiUrl = `https://snapsave.app/api/ajax?url=${encodeURIComponent(args[0])}`;
                    const response = await axios.post(apiUrl, {}, {
                        headers: {
                            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                            'X-Requested-With': 'XMLHttpRequest'
                        }
                    });
                    if (response.data && response.data.video_url) {
                        const videoUrl = response.data.video_url;
                        const videoBuffer = await axios({ url: videoUrl, responseType: 'arraybuffer' });
                        await sock.sendMessage(from, { video: Buffer.from(videoBuffer.data), caption: '📱 Facebook Video' });
                    } else {
                        throw new Error('No video URL found');
                    }
                } catch (error) {
                    console.error('FB download error:', error);
                    reply('❌ Gagal download video Facebook. Coba URL lain atau cek kembali.');
                }
                break;

            case 'twitter':
                if (!args[0]) return reply('❌ Masukkan URL Twitter');
                await reply('⏳ Mengunduh video Twitter...');
                try {
                    // Menggunakan API alternatif (twitsave.com)
                    const apiUrl = `https://twitsave.com/info?url=${encodeURIComponent(args[0])}`;
                    const response = await axios.get(apiUrl);
                    // Ekstrak URL video dari HTML (pendekatan sederhana)
                    const match = response.data.match(/<video[^>]+src="([^"]+)"/);
                    if (match && match[1]) {
                        const videoUrl = match[1];
                        const videoBuffer = await axios({ url: videoUrl, responseType: 'arraybuffer' });
                        await sock.sendMessage(from, { video: Buffer.from(videoBuffer.data), caption: '🐦 Twitter Video' });
                    } else {
                        throw new Error('No video found');
                    }
                } catch (error) {
                    console.error('Twitter download error:', error);
                    reply('❌ Gagal download video Twitter. Coba URL lain.');
                }
                break;


            case 'tiktok':
                if (!args[0]) return reply('❌ URL TikTok');
                await reply('⏳ Download TikTok...');
                try {
                    const res = await axios.get(`https://tikwm.com/api/?url=${encodeURIComponent(args[0])}`);
                    if (res.data?.data?.play) {
                        const vid = await axios({ url: res.data.data.play, responseType: 'arraybuffer' });
                        await sock.sendMessage(from, { video: Buffer.from(vid.data), caption: '📱 TikTok' });
                    } else throw new Error();
                } catch { reply('❌ Gagal download TikTok'); }
                break;

            case 'ytmp3':
                if (!args[0]) return reply('❌ URL YouTube');
                await reply('⏳ Download audio...');
                try {
                    const cleanUrl = args[0].split('?')[0];
                    const outputPath = path.join(__dirname, `audio_${Date.now()}.mp3`);
                    const command = `yt-dlp -x --audio-format mp3 --audio-quality 0 --ffmpeg-location "${path.dirname(FFMPEG_PATH)}" -o "${outputPath}" "${cleanUrl}"`;
                    await execPromise(command);
                    const buffer = fs.readFileSync(outputPath);
                    await sock.sendMessage(from, { audio: buffer, mimetype: 'audio/mp4', ptt: false });
                    fs.unlinkSync(outputPath);
                    await reply('✅ Audio MP3 terkirim!');
                } catch (e) {
                    console.error(e);
                    reply(`❌ Gagal: ${e.message}`);
                }
                break;

            case 'ytmp4':
                if (!args[0]) return reply('❌ URL YouTube');
                await reply('⏳ Download video...');
                try {
                    const cleanUrl = args[0].split('?')[0];
                    const outputPath = path.join(__dirname, `video_${Date.now()}.mp4`);
                    const command = `yt-dlp -f "best[ext=mp4]" --ffmpeg-location "${path.dirname(FFMPEG_PATH)}" -o "${outputPath}" "${cleanUrl}"`;
                    await execPromise(command);
                    const buffer = fs.readFileSync(outputPath);
                    await sock.sendMessage(from, { video: buffer, caption: '📹 YouTube Video' });
                    fs.unlinkSync(outputPath);
                    await reply('✅ Video MP4 terkirim!');
                } catch (e) {
                    console.error(e);
                    reply(`❌ Gagal: ${e.message}`);
                }
                break;

            case 'sticker':
                const quotedMsg = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
                if (!quotedMsg) return reply('❌ Reply ke gambar/video');
                const mediaType = Object.keys(quotedMsg).find(k => k === 'imageMessage' || k === 'videoMessage');
                if (!mediaType) return reply('❌ Hanya gambar/video');
                const isVideo = mediaType === 'videoMessage';
                const mediaStream = await downloadContentFromMessage(quotedMsg[mediaType], isVideo ? 'video' : 'image');
                let stickerBuffer = Buffer.from([]);
                for await (const chunk of mediaStream) stickerBuffer = Buffer.concat([stickerBuffer, chunk]);
                const inputFile = path.join(__dirname, `input_${Date.now()}.${isVideo ? 'mp4' : 'jpg'}`);
                const outputFile = path.join(__dirname, `sticker_${Date.now()}.webp`);
                fs.writeFileSync(inputFile, stickerBuffer);
                try {
                    const ffmpeg = ffmpegStatic || 'ffmpeg';
                    if (isVideo) {
                        await execPromise(`"${ffmpeg}" -i "${inputFile}" -vf "fps=10,scale=512:512:flags=lanczos" -c:v libwebp -lossless 0 -q:v 70 -loop 0 "${outputFile}"`);
                    } else {
                        await execPromise(`"${ffmpeg}" -i "${inputFile}" -vf "scale=512:512:force_original_aspect_ratio=increase,crop=512:512" -c:v libwebp -lossless 1 -q:v 80 "${outputFile}"`);
                    }
                    const finalStickerBuffer = fs.readFileSync(outputFile);
                    await sock.sendMessage(from, { sticker: finalStickerBuffer }, { quoted: msg });
                    await reply('✅ Stiker terkirim!');
                } catch (err) {
                    console.error('FFmpeg error:', err);
                    await reply('❌ Gagal konversi stiker. Pastikan file valid.');
                }
                fs.unlinkSync(inputFile);
                if (fs.existsSync(outputFile)) fs.unlinkSync(outputFile);
                break;

            case 'audio':
                if (args.length < 2) return reply(`❌ ${prefix}audio <target> <url/file> [caption]`);
                let target = args[0];
                let src = args[1];
                let cap = args.slice(2).join(' ');
                if (!target.includes('@')) target = `${target}@s.whatsapp.net`;
                try {
                    if (src.startsWith('http')) {
                        const res = await axios({ url: src, responseType: 'arraybuffer' });
                        await sock.sendMessage(target, { audio: Buffer.from(res.data), mimetype: 'audio/mp4', ptt: false });
                    } else {
                        const local = path.join(__dirname, src);
                        if (!fs.existsSync(local)) return reply(`❌ File "${src}" tidak ada`);
                        await sock.sendMessage(target, { audio: fs.readFileSync(local), mimetype: 'audio/mp4', ptt: false });
                    }
                    if (cap) await sock.sendMessage(target, { text: cap });
                    await reply('✅ Audio terkirim!');
                } catch { reply('❌ Gagal kirim audio'); }
                break;

            case 'sendtochannel':
                if (args.length < 2) return reply(`❌ ${prefix}sendtochannel <channelID> <url> [caption]`);
                let chn = args[0];
                let aud = args[1];
                let capchn = args.slice(2).join(' ');
                if (!chn.includes('@')) chn = `${chn}@newsletter`;
                try {
                    const res = await axios({ url: aud, responseType: 'arraybuffer' });
                    await sock.sendMessage(chn, { audio: Buffer.from(res.data), mimetype: 'audio/mp4', ptt: false });
                    if (capchn) await sock.sendMessage(chn, { text: capchn });
                    await reply('✅ Audio terkirim ke channel!');
                } catch { reply('❌ Gagal kirim ke channel'); }
                break;

            case 'setreply':
                const p = args.join(' ').split('|');
                if (p.length < 2) return reply(`❌ ${prefix}setreply kata | balasan`);
                db.replies[p[0].trim().toLowerCase()] = p[1].trim();
                saveDB();
                await reply(`✅ Auto reply "${p[0]}" disimpan.`);
                break;

            case 'listreply':
                const keys = Object.keys(db.replies);
                if (!keys.length) return reply('📭 Kosong');
                let list = '📝 Auto reply:\n';
                keys.forEach(k => list += `• ${k} → ${db.replies[k]}\n`);
                await reply(list);
                break;

            case 'delreply':
                const del = args.join(' ').toLowerCase();
                if (!db.replies[del]) return reply('❌ Tidak ditemukan');
                delete db.replies[del];
                saveDB();
                await reply(`🗑️ "${del}" dihapus.`);
                break;

            case 'schedule':
                const sch = args.join(' ').split('|');
                if (sch.length < 2) return reply(`❌ ${prefix}schedule YYYY-MM-DD HH:MM | pesan`);
                const t = moment(sch[0].trim(), 'YYYY-MM-DD HH:mm');
                if (!t.isValid() || t.isBefore(moment())) return reply('❌ Waktu tidak valid');
                const id = `TASK_${Date.now()}`;
                db.schedules.push({ id, type: 'text', time: t.format(), target: from, payload: sch[1].trim() });
                saveDB();
                await reply(`⏰ Terjadwal ID: ${id} pada ${t.format('LLLL')}`);
                break;

            case 'scheduleaudio':
                const audsch = args.join(' ').split('|');
                if (audsch.length < 3) return reply(`❌ ${prefix}scheduleaudio waktu | target | url`);
                const at = moment(audsch[0].trim(), 'YYYY-MM-DD HH:mm');
                if (!at.isValid() || at.isBefore(moment())) return reply('❌ Waktu tidak valid');
                let atarget = audsch[1].trim();
                if (!atarget.includes('@')) atarget = `${atarget}@s.whatsapp.net`;
                const aid = `AUDIO_${Date.now()}`;
                db.schedules.push({ id: aid, type: 'audio', time: at.format(), target: atarget, url: audsch[2].trim() });
                saveDB();
                await reply(`⏰ Audio terjadwal ID: ${aid} pada ${at.format('LLLL')}`);
                break;

            case 'showschedules':
                if (!db.schedules.length) return reply('🗓️ Tidak ada jadwal');
                let schedMsg = '📅 Jadwal:\n';
                db.schedules.forEach(s => schedMsg += `ID: ${s.id}\nWaktu: ${s.time}\nTipe: ${s.type}\nTarget: ${s.target}\n\n`);
                await reply(schedMsg);
                break;

            case 'cancelschedule':
                const cid = args[0];
                const before = db.schedules.length;
                db.schedules = db.schedules.filter(s => s.id !== cid);
                if (db.schedules.length === before) return reply('❌ ID tidak ditemukan');
                saveDB();
                await reply(`🗑️ Jadwal ${cid} dibatalkan.`);
                break;

            case 'info':
                const uptime = process.uptime();
                await reply(`📊 *Info Bot*\nUptime: ${Math.floor(uptime / 3600)}h ${Math.floor((uptime % 3600) / 60)}m ${Math.floor(uptime % 60)}s\nPrefix: ${prefix}\nOwner: ${ownerNumbers[0]}`);
                break;

            default:
                await reply(`❌ Perintah tidak dikenal. Ketik ${prefix}menu`);
        }
    });
}

startBot();