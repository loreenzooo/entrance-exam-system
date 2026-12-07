"""
Real face recognition logic using the face_recognition library.

These functions work on raw image bytes (decoded from the base64
photo sent by the kiosk's camera capture). Kept independent of Flask
so they can be tested directly with sample images later, if needed.
"""
import base64
import io
import numpy as np
from PIL import Image
import face_recognition

# 0 is ~4x faster than the library default (1) and is enough for a kiosk
# photo where the face fills the frame. Raise to 1 if small faces are
# being missed on a better-lit, wider shot.
DETECTION_UPSAMPLE = 0

# Recognition strictness. 0.6 is the library's "typical" tolerance and 0.5
# is strict, but a kiosk false-matched a different person at 0.5 - with a
# single enrolled face the runner-up margin cannot protect you, so the
# absolute threshold is the only guard and it needs to be strict.
MATCH_THRESHOLD = 0.45
MATCH_MARGIN = 0.06
DUPLICATE_THRESHOLD = 0.5

# A small or blurry face produces a weak, near-average embedding that can
# land close to anyone's, so those captures are rejected instead.
MIN_FACE_RATIO = 0.15   # face box must cover at least 15% of width AND height
MIN_SHARPNESS = 25.0    # variance of the Laplacian over the face crop


def _decode_image(image_data):
    """
    The kiosk sends the photo as a base64 data URL, like:
    'data:image/jpeg;base64,/9j/4AAQSkZJRg...'
    This strips the header and turns it into a NumPy array
    (the format face_recognition expects).
    """
    header, encoded = image_data.split(',', 1)
    image_bytes = base64.b64decode(encoded)
    image = Image.open(io.BytesIO(image_bytes)).convert('RGB')
    return np.array(image)


def _quality_problem(image_array, location):
    """Reject captures that would produce an unreliable encoding."""
    top, right, bottom, left = location
    height, width = image_array.shape[:2]

    if (bottom - top) < height * MIN_FACE_RATIO or (right - left) < width * MIN_FACE_RATIO:
        return 'face_too_small'

    crop = image_array[top:bottom, left:right].astype(np.float32).mean(axis=2)
    if crop.shape[0] < 3 or crop.shape[1] < 3:
        return 'face_too_small'

    laplacian = (-4 * crop[1:-1, 1:-1]
                 + crop[:-2, 1:-1] + crop[2:, 1:-1]
                 + crop[1:-1, :-2] + crop[1:-1, 2:])
    if float(laplacian.var()) < MIN_SHARPNESS:
        return 'blurry'

    return None


def read_face(image_data):
    """
    Decode once, detect once, and encode from that single detection.

    The default flow here used to detect faces twice (once for the
    quality check, once inside face_encodings). At 0.4s per detection
    on a laptop CPU that was a third of the wait.

    Returns (encoding, problem) - exactly one is None. `problem` is a
    short key the caller turns into a user-facing message.
    """
    image_array = _decode_image(image_data)
    locations = face_recognition.face_locations(
        image_array, number_of_times_to_upsample=DETECTION_UPSAMPLE)

    if not locations:
        return None, 'no_face'
    if len(locations) > 1:
        return None, 'multiple_faces'

    problem = _quality_problem(image_array, locations[0])
    if problem:
        return None, problem

    encodings = face_recognition.face_encodings(
        image_array, known_face_locations=locations)
    if not encodings:
        return None, 'no_encoding'

    # face_recognition returns a NumPy array - convert to a plain
    # Python list so it can be stored as JSON in the database.
    return encodings[0].tolist(), None

def _best_match(new_encoding, all_applicants):
    """Returns (closest_applicant, its_distance, second_closest_distance)."""
    candidates = [a for a in all_applicants if a.face_encoding]
    if not candidates:
        return None, None, None

    stored = np.array([a.face_encoding for a in candidates])
    distances = face_recognition.face_distance(stored, np.array(new_encoding))
    order = np.argsort(distances)

    best = order[0]
    second = float(distances[order[1]]) if len(order) > 1 else None
    print(f"[face] closest={candidates[best].registration_number} "
          f"distance={distances[best]:.3f} second={second}")  # remove once tuned
    return candidates[best], float(distances[best]), second

def find_duplicate(new_encoding, all_applicants, threshold=DUPLICATE_THRESHOLD):
    """Registration: is this face already registered?"""
    applicant, dist, _ = _best_match(new_encoding, all_applicants)
    if applicant is not None and dist <= threshold:
        return applicant
    return None

def find_match(new_encoding, all_applicants,
               threshold=MATCH_THRESHOLD, margin=MATCH_MARGIN):
    """Time In: identify who this is. Must be close AND clearly closer
    than the runner-up, otherwise treat as 'not identified'."""
    applicant, dist, second = _best_match(new_encoding, all_applicants)
    if applicant is None or dist > threshold:
        return None
    if second is not None and (second - dist) < margin:
        return None
    return applicant
