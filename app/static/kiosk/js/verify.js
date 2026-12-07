// Logic specific to the verify.html page.
// Wires together: camera.js (turns on webcam, captures a still frame)
// and face-detector.js (live face/lighting feedback while camera runs).

document.addEventListener('DOMContentLoaded', async function () {
    const status = document.getElementById('face-status');
    const frame = document.getElementById('camera-frame');
    const captureBtn = document.getElementById('capture-btn');
    let submitting = false;

    captureBtn.addEventListener('click', function () {
        if (submitting) {
            return;
        }
        submitting = true;
        captureBtn.disabled = true;

        const dataUrl = captureFrame('camera-video', 'camera-canvas');
        document.getElementById('photo_data').value = dataUrl;
        document.getElementById('verify-form').submit();
    });

    try {
        await startCamera('camera-video');
    } catch (error) {
        console.error('Could not start the camera:', error);
        status.textContent = 'Camera unavailable. Allow camera access, then reload this page.';
        frame.classList.replace('frame-warning', 'frame-bad');
        return;
    }

    status.textContent = 'Loading face detection...';

    let modelTimeout;
    try {
        await Promise.race([
            loadFaceDetectionModels(),
            new Promise((_, reject) => {
                modelTimeout = window.setTimeout(
                    () => reject(new Error('Face detection model loading timed out')),
                    15000
                );
            })
        ]);
    } catch (error) {
        console.error('Could not load face detection:', error);
        frame.classList.remove('frame-warning', 'frame-good');
        frame.classList.add('frame-bad');
        status.textContent = 'Face detection failed to load. Please reload and try again.';
        return;
    } finally {
        window.clearTimeout(modelTimeout);
    }

    startFaceDetectionLoop(
        'camera-video',      // video element
        'brightness-canvas', // hidden canvas used just for brightness sampling
        'camera-frame',      // wrapper div that changes border color
        'face-status',       // text status message
        'capture-btn'        // capture button - only enabled when face looks good
    );
});