# LOCKED IN – GitHub Pages + Google Sheets + Reminders

## ไฟล์ในโปรเจกต์
| ไฟล์ | สถานะ | หน้าที่ |
|---|---|---|
| `index.html`, `css/style.css`, `js/app.js` | แยกจากไฟล์เดียวเดิม (หน้าตาเหมือนเดิม) | แอปหลัก |
| `js/config.js` | **ใหม่** | ค่าตั้งค่าสาธารณะ (URL ของ Apps Script, Firebase web config) |
| `js/googleSheets.js` | **ใหม่** | ซิงก์ข้อมูลกับ Google Sheets |
| `js/reminders.js` | **ใหม่** | ตั้งเวลาแจ้งเตือน + Web Notifications + ลงทะเบียน Push |
| `sw.js` | **ใหม่** | Service Worker (แจ้งเตือนตอนปิดเว็บ, กดแล้วเปิดหน้า Check-in) |
| `backend/Code.gs` | **ใหม่** | Google Apps Script: บัญชีผู้ใช้, ฐานข้อมูล Sheets, ตัวส่ง Push ทุกนาที |
| `assets/logo.webp` | **ใหม่** | ไอคอนแจ้งเตือน |

ที่แก้ใน `js/app.js` (เฉพาะจุดเชื่อมต่อ): `save()` เรียกซิงก์, `doAuth()` รองรับโหมด Sheets, ปุ่มดวงตาสลับ Eye/Eye Off, หน้า Settings แทนสวิตช์แจ้งเตือนเดิมด้วยการ์ด Reminders, เริ่มต้นแอปอ่าน `?go=chk&rid=…`

**ถ้ายังไม่ตั้งค่า (`PASTE_…` ใน config.js)** แอปทำงานแบบเดิมทุกอย่างด้วย LocalStorage ไม่พัง

## 1) ระบบเปิด–ปิดรหัสผ่าน
ไม่ต้องตั้งค่า มีใน Login / Register / Confirm Password / New Password / Confirm New Password ค่าเริ่มต้นซ่อนเสมอ กดแล้วสลับไอคอน Lucide `eye` ↔ `eye-off` โดยข้อความไม่หาย

## 2) ติดตั้ง Google Sheets
1. สร้าง Google Sheet ใหม่ → **Extensions > Apps Script**
2. วางโค้ดจาก `backend/Code.gs` ลงในไฟล์ Code.gs
3. เลือกฟังก์ชัน `setup` แล้วกด Run (อนุญาตสิทธิ์) จะสร้างชีต Users, Sessions, Activities, CheckIns, Settings, Reminders, PushTokens และตั้ง Trigger ส่งแจ้งเตือนทุก 1 นาที
4. **Deploy > New deployment > Web app** → Execute as: **Me**, Who has access: **Anyone** → คัดลอก URL ที่ลงท้าย `/exec`
5. วาง URL ใน `js/config.js` ที่ `API_URL`
6. **อย่าแชร์ชีตให้ใคร** ชีต Users เก็บค่าแฮชรหัสผ่าน (ไม่ใช่รหัสผ่าน) และ Sessions เก็บแฮชของโทเค็น
7. ทุกครั้งที่แก้ Code.gs ต้อง Deploy > Manage deployments > Edit > New version

ความปลอดภัย: เบราว์เซอร์ส่งเฉพาะค่าที่ derive จากรหัสผ่านด้วย PBKDF2 (ไม่ส่ง/ไม่เก็บรหัสผ่านจริง) เซิร์ฟเวอร์เก็บ HMAC พร้อม salt และ pepper ใน Script Properties ทุกคำขอตรวจโทเค็นฝั่ง Backend และ userId มาจากโทเค็นเท่านั้น มีจำกัดการลองรหัส 8 ครั้ง/10 นาที ลืมรหัสผ่านส่งรหัส 6 หลักทางอีเมลผ่าน MailApp

พฤติกรรมซิงก์: ทุกการบันทึกส่ง snapshot ไป Sheets (หน่วง 0.8 วินาที) มีสถานะ กำลังบันทึก / บันทึกสำเร็จ / ผิดพลาด (แตะเพื่อลองใหม่) ถ้าอีกอุปกรณ์บันทึกใหม่กว่า Backend จะปฏิเสธ (`stale`) แล้วดึงข้อมูลใหม่มาแทน ข้อมูลเดิมในเครื่องจะถูกอัปโหลดตอนล็อกอินครั้งแรก

## 3) ติดตั้ง GitHub Pages
1. สร้าง repo → อัปโหลดทุกไฟล์ยกเว้นโฟลเดอร์ `backend/` (เก็บไว้เฉพาะใน Apps Script)
2. Settings > Pages > Deploy from branch > `main` / root
3. เปิด `https://<user>.github.io/<repo>/`

## 4) แจ้งเตือนขณะเปิดเว็บ
ไม่ต้องใช้ Backend: Settings > การแจ้งเตือน > **Enable Notifications** > **Test Notification** เพิ่มการแจ้งเตือนด้วย **Add Reminder** (ครั้งเดียว/ทุกวัน/จันทร์–ศุกร์/เสาร์–อาทิตย์/เลือกวันเอง) มี Snooze 5/10/30 นาที, Quiet Hours, Timezone เริ่มต้น Asia/Bangkok และข้ามอัตโนมัติถ้าเช็กอินกิจกรรมนั้นแล้ววันนี้ ใช้ `tag` เดียวกันป้องกันแจ้งซ้ำ

## 5) Push ขณะปิดเว็บ (ต้องตั้งค่าเอง)
1. สร้างโปรเจกต์ Firebase → Project settings > General > เพิ่ม Web app → คัดลอก config ใส่ `FIREBASE` ใน `config.js`
2. Project settings > Cloud Messaging > Web configuration > Generate key pair → ใส่ `VAPID_KEY`
3. Project settings > Service accounts > Generate new private key → เปิดไฟล์ JSON แล้ววางทั้งก้อนใน Apps Script: Project Settings > Script Properties > เพิ่ม `FCM_SERVICE_ACCOUNT` (ห้ามใส่ใน GitHub)
4. เปิดเว็บ > Settings > กด **เปิดแจ้งเตือนขณะปิดเว็บ** สถานะจะเป็น "เปิดใช้งานบนอุปกรณ์นี้แล้ว" ก็ต่อเมื่อ Backend บันทึก subscription สำเร็จเท่านั้น
5. ถ้ายังไม่ตั้งค่า หน้า Settings จะแสดง "ยังไม่ได้ตั้งค่า" พร้อมคำแนะนำ ไม่แสดงว่าพร้อมใช้งาน

ข้อจำกัด: Trigger ของ Apps Script ละเอียดสุด 1 นาที (เตือนอาจช้าได้ 1–2 นาที) iPhone ต้อง "Add to Home Screen" และ iOS 16.4+ จึงรับ Push ได้ ปุ่ม Snooze บนตัว Notification ไม่มี ให้กดแจ้งเตือนเพื่อเปิดแอปแล้วเลือก Snooze

## วิธีทดสอบ
1. กดดวงตาทุกช่องรหัสผ่าน (Login, Register ×2, ลืมรหัสผ่าน ×2): ไอคอนสลับ ข้อความไม่หาย รีโหลดแล้วซ่อน
2. สมัครสมาชิก → ดูชีต Users ต้องมีแถวใหม่ (คอลัมน์ hash ไม่ใช่รหัสผ่าน) → ล็อกอิน
3. เลือกกิจกรรม → Save → เช็กอิน → ดูชีต Activities / CheckIns / Settings ว่ามีแถวของ userId นั้น
4. ล้างข้อมูลเบราว์เซอร์ → ล็อกอินใหม่ → ข้อมูลและประวัติกลับมา
5. สมัครอีกบัญชี → ต้องไม่เห็นข้อมูลของบัญชีแรก
6. ตั้ง Reminder เวลาอีก 2 นาที → ต้องมี Notification + กล่อง Snooze; เช็กอินแล้วตั้งใหม่ต้องไม่แจ้ง
7. (Push) ปิดแท็บ รอเวลา → ต้องมี Notification กดแล้วเปิดหน้า Check-in
8. ทดสอบบนมือถือผ่าน URL ของ GitHub Pages (Notification/Service Worker ต้องใช้ HTTPS)

## ที่ยังไม่ได้ทดสอบกับของจริง
Code.gs, การเชื่อม Google Sheets, Firebase และ Push ผมทดสอบได้เฉพาะไวยากรณ์ และการแปลงข้อมูลไป–กลับของโค้ดฝั่งเว็บ (ผ่าน) การทำงานจริงกับ Google/Firebase ต้องทดสอบตามรายการด้านบนหลังตั้งค่า
