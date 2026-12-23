// Photos of the club news: private bucket "club-photos", path "<club id>/<random id>.jpg". They are opened through
// /photo/<id>, where the database checks every time that the parents of the young members on it still agree.
export const CLUB_PHOTOS = "club-photos";
export const clubPhotoPath = (club: string) => `${club}/${crypto.randomUUID()}.jpg`;
