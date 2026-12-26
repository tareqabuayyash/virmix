# VirMix Lab — تطبيق أندرويد للتجارب

غلاف Capacitor معزول للاختبار المحلي. ليس نسخة الإنتاج.

| | |
|---|---|
| الاسم | VirMix Lab |
| applicationId | `com.virmix.lab` |
| المحتوى | نسخة من `dist/` في جذر المستودع |
| مشروع أندرويد | `lab/capacitor-app/android/`، يُولَّد محلياً ولا يُرفع إلى Git |

الإنتاج مستقل تماماً: `app.virmix.twa` في مجلد `android/` الجذري. **شغّل كل أوامر `cap` من هذا المجلد فقط، لا من جذر المستودع.**

القواعد وخلفية القرار في [`lab/android-capacitor`](../android-capacitor) و[`CLAUDE.md`](../../CLAUDE.md).

## المتطلبات على جهازك

- Node 22 أو أحدث.
- Android Studio، ومنه Android SDK Platform 36.
- JDK 21، ويأتي مع Android Studio.

## ضبط ANDROID_HOME

المسار الافتراضي لـ SDK يظهر في Android Studio ← Settings ← Languages & Frameworks ← Android SDK.

Windows ‏(PowerShell)، ثم أعد فتح الطرفية:

```powershell
[Environment]::SetEnvironmentVariable('ANDROID_HOME', "$env:LOCALAPPDATA\Android\Sdk", 'User')
```

macOS، في `~/.zshrc`:

```bash
export ANDROID_HOME="$HOME/Library/Android/sdk"
```

Linux، في `~/.bashrc`:

```bash
export ANDROID_HOME="$HOME/Android/Sdk"
```

## الإعداد أول مرة

من جذر المستودع:

```bash
npm ci
```

```bash
cd lab/capacitor-app
```

```bash
npm ci
```

ابنِ الموقع قبل إضافة أندرويد، لأن Capacitor ينسخ `dist/`:

```bash
npm run web
```

```bash
npm run android:add
```

## بعد كل تعديل على الموقع

من `lab/capacitor-app`. يبني الموقع ثم ينفّذ `cap sync android`:

```bash
npm run android:sync
```

## بناء APK تجريبي

محلياً فقط، من `lab/capacitor-app/android`.

Windows:

```powershell
.\gradlew.bat assembleDebug
```

macOS وLinux:

```bash
./gradlew assembleDebug
```

الناتج: `app/build/outputs/apk/debug/app-debug.apk`

## قبل التجربة

- **استخدم مشروع Supabase تجريبياً.** قيم `SUPABASE_URL` و`SUPABASE_ANON_KEY` وقت البناء تُحفظ داخل APK. لا قيم إنتاج ولا مفاتيح سرية. دون ضبطهما يعمل التطبيق ببيانات وهمية محلية.
- استخدم الرمز لتأكيد الحساب، لأن روابط البريد تفتح المتصفح لا التطبيق.
- القالب المولَّد يفعّل `android:allowBackup`. عطّله في `AndroidManifest.xml` قبل استخدام حسابات حقيقية.
- لا تضف `com.virmix.lab` إلى `assetlinks.json`، فهو للإنتاج فقط.
- عند ترقية Capacitor غيّر الحزم الثلاث إلى الإصدار نفسه. الإصدار 9 يحتاج Node 24.

## أعطال شائعة

| الرسالة | الحل |
|---|---|
| `Could not find the web assets directory` | شغّل `npm run web` أولاً |
| `SDK location not found` | اضبط `ANDROID_HOME` وأعد فتح الطرفية |
| `invalid source release: 21` | اجعل `JAVA_HOME` يشير إلى JDK 21 |
