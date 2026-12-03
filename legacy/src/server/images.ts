// Images on disk: receipt photos and group pictures. A scan first stores a
// draft image; saving the receipt moves it to the group's image folder, where
// the group picture lives too. Everything is below the data directory, in a
// folder per group, so one group can never reach the images of another.

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { dataDir } from './config.mjs';
import { ApiError, invalid, notFound } from './http';

/** Drafts that never became a receipt are removed after this time. */
const DRAFT_LIFETIME_MS = 24 * 60 * 60 * 1000;

const IMAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Photos from a phone camera are a few megabytes. */
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

export function unreadableImage(): ApiError {
    return invalid('Das Bild konnte nicht gelesen werden. Bitte ein JPEG- oder PNG-Foto wählen.');
}

function tooLarge(): ApiError {
    return new ApiError(413, 'too_large', 'Das Bild ist zu groß (höchstens 20 MB).');
}

/** The image a request carries as its body: not empty, not too large, and an image at all. */
export async function readUploadedImage(request: Request): Promise<Buffer> {
    const declared = Number(request.headers.get('content-length') ?? 0);
    if (declared > MAX_UPLOAD_BYTES) throw tooLarge();
    const image = Buffer.from(await request.arrayBuffer());
    if (image.length === 0) throw invalid('Es wurde kein Bild hochgeladen.');
    if (image.length > MAX_UPLOAD_BYTES) throw tooLarge();
    try {
        await sharp(image, { failOn: 'none' }).metadata();
    } catch {
        throw unreadableImage();
    }
    return image;
}

function draftDir(groupId: number): string {
    return path.join(dataDir(), 'drafts', String(groupId));
}

function draftFile(groupId: number, imageId: string): string {
    // The id is a UUID made here; anything else never touches the file system.
    if (!IMAGE_ID.test(imageId)) throw notFound('Dieses Zettelbild gibt es nicht.');
    return path.join(draftDir(groupId), `${imageId}.jpg`);
}

/** Stores the JPEG of a scan as a draft and returns its handle. */
export function saveDraftImage(groupId: number, jpeg: Buffer): string {
    const imageId = randomUUID();
    fs.mkdirSync(draftDir(groupId), { recursive: true });
    fs.writeFileSync(draftFile(groupId, imageId), jpeg);
    return imageId;
}

export function readDraftImage(groupId: number, imageId: string): Buffer {
    const file = draftFile(groupId, imageId);
    if (!fs.existsSync(file)) throw notFound('Dieses Zettelbild gibt es nicht mehr.');
    return fs.readFileSync(file);
}

/**
 * Turns a draft image into the image of a saved receipt.
 * Returns the path to store in the database, relative to the data directory.
 */
export function adoptDraftImage(groupId: number, imageId: string): string {
    const source = draftFile(groupId, imageId);
    if (!fs.existsSync(source)) {
        throw notFound('Das Zettelbild ist nicht mehr da. Bitte scanne den Zettel noch einmal.');
    }
    const relative = path.join('images', String(groupId), `${imageId}.jpg`);
    const target = path.join(dataDir(), relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.renameSync(source, target);
    return relative;
}

/**
 * Where the photo of a receipt lies whose handle the device chose itself (a
 * photo that waited there for the server), relative to the data directory.
 * The handle must be a UUID; anything else never touches the file system.
 */
export function receiptImagePathFor(groupId: number, imageId: string): string {
    if (!IMAGE_ID.test(imageId)) {
        throw invalid('Die Kennung des Fotos ist ungültig.');
    }
    return path.join('images', String(groupId), `${imageId}.jpg`);
}

/** Writes an image to a path from receiptImagePathFor or the database. */
export function writeStoredImage(imagePath: string, jpeg: Buffer): void {
    const root = dataDir();
    const file = path.resolve(root, imagePath);
    if (!file.startsWith(root + path.sep)) throw notFound('Dieses Bild gibt es nicht.');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, jpeg);
}

/**
 * A stored image: the photo of a receipt or the picture of a group. The path
 * comes from the database, never from the request.
 */
export function readStoredImage(imagePath: string): Buffer {
    const root = dataDir();
    const file = path.resolve(root, imagePath);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) {
        throw notFound('Dieses Bild gibt es nicht.');
    }
    return fs.readFileSync(file);
}

/** Edge of a group picture in pixels: sharp enough for the settings on a phone screen. */
export const GROUP_IMAGE_SIZE = 512;

/**
 * Stores the picture of a group: upright as the camera held it, cut to a
 * square around its middle, on white where it was transparent.
 * Returns the path to store in the database, relative to the data directory.
 * Every upload gets a new file name, so the address of the picture changes
 * with it and browsers may keep each version for good.
 */
export async function saveGroupImage(groupId: number, image: Buffer): Promise<string> {
    let jpeg: Buffer;
    try {
        jpeg = await sharp(image, { failOn: 'none' })
            .rotate()
            .resize({
                width: GROUP_IMAGE_SIZE,
                height: GROUP_IMAGE_SIZE,
                // The middle, not what sharp finds most striking: people expect to
                // know beforehand what will be cut off.
                fit: 'cover',
                position: 'centre',
            })
            .flatten({ background: '#ffffff' })
            .jpeg({ quality: 82 })
            .toBuffer();
    } catch {
        // It looked like an image but could not be decoded.
        throw unreadableImage();
    }
    const relative = path.join('images', String(groupId), `group-${randomUUID()}.jpg`);
    const target = path.join(dataDir(), relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, jpeg);
    return relative;
}

/**
 * What the client knows a group picture by: a handle that changes with every
 * upload. Null without a picture.
 */
export function groupImageVersion(imagePath: string | null): string | null {
    if (!imagePath) return null;
    return path.basename(imagePath, '.jpg').replace(/^group-/, '');
}

/** Deletes a stored image that nothing refers to any more. A missing file is fine. */
export function removeStoredImage(imagePath: string): void {
    const root = dataDir();
    const file = path.resolve(root, imagePath);
    if (file.startsWith(root + path.sep)) fs.rmSync(file, { force: true });
}

/** Width of the small version for lists: several times the tile, for sharp phone screens. */
const SMALL_WIDTH = 160;

/** A small version of a receipt image, so that a list does not load full photos. */
export function smallImage(jpeg: Buffer): Promise<Buffer> {
    return sharp(jpeg)
        .resize({ width: SMALL_WIDTH, withoutEnlargement: true })
        .jpeg({ quality: 70 })
        .toBuffer();
}

/** Removes draft images of all groups that are older than a day. */
export function removeOldDrafts(now = Date.now()): void {
    const root = path.join(dataDir(), 'drafts');
    let groups: string[];
    try {
        groups = fs.readdirSync(root);
    } catch {
        return;
    }
    for (const group of groups) {
        const dir = path.join(root, group);
        try {
            for (const name of fs.readdirSync(dir)) {
                const file = path.join(dir, name);
                if (now - fs.statSync(file).mtimeMs > DRAFT_LIFETIME_MS)
                    fs.rmSync(file, { force: true });
            }
        } catch {
            // A file vanished in between or the entry is not a folder: nothing to clean.
        }
    }
}
