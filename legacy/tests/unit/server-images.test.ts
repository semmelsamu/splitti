import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
    GROUP_IMAGE_SIZE,
    groupImageVersion,
    readStoredImage,
    removeStoredImage,
    saveGroupImage,
} from '../../src/server/images';

let dataDir: string;
let before: string | undefined;

beforeEach(() => {
    before = process.env.DATA_DIR;
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'splitti-images-'));
    process.env.DATA_DIR = dataDir;
});

afterEach(() => {
    if (before === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = before;
    fs.rmSync(dataDir, { recursive: true, force: true });
});

/** A picture with a red left half and a blue right half. */
function redBlue(width: number, height: number): Promise<Buffer> {
    const half = Math.floor(width / 2);
    return sharp({ create: { width, height, channels: 3, background: '#0000ff' } })
        .composite([
            {
                input: { create: { width: half, height, channels: 3, background: '#ff0000' } },
                left: 0,
                top: 0,
            },
        ])
        .png()
        .toBuffer();
}

async function pixel(jpeg: Buffer, x: number, y: number): Promise<number[]> {
    const { data, info } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
    const at = (y * info.width + x) * info.channels;
    return [...data.subarray(at, at + 3)];
}

describe('group pictures on disk', () => {
    it('stores a square JPEG in the image folder of the group', async () => {
        const stored = await saveGroupImage(7, await redBlue(900, 600));
        expect(stored).toMatch(/^images\/7\/group-[0-9a-f-]{36}\.jpg$/);

        const meta = await sharp(readStoredImage(stored)).metadata();
        expect(meta.format).toBe('jpeg');
        expect(meta.width).toBe(GROUP_IMAGE_SIZE);
        expect(meta.height).toBe(GROUP_IMAGE_SIZE);
    });

    it('cuts the square out of the middle', async () => {
        // Wide picture, red left half and blue right half: the cut keeps as much of both.
        const jpeg = readStoredImage(await saveGroupImage(7, await redBlue(900, 600)));
        const [leftRed, , leftBlue] = await pixel(jpeg, 60, 256);
        const [rightRed, , rightBlue] = await pixel(jpeg, 450, 256);
        expect(leftRed).toBeGreaterThan(200);
        expect(leftBlue).toBeLessThan(60);
        expect(rightBlue).toBeGreaterThan(200);
        expect(rightRed).toBeLessThan(60);
    });

    it('brings a small picture to the same size', async () => {
        const stored = await saveGroupImage(7, await redBlue(60, 40));
        const meta = await sharp(readStoredImage(stored)).metadata();
        expect([meta.width, meta.height]).toEqual([GROUP_IMAGE_SIZE, GROUP_IMAGE_SIZE]);
    });

    it('turns the picture upright as the camera held it', async () => {
        // Stored lying on its side: red on the left. Orientation 6 says "turn 90° clockwise",
        // which brings red to the top.
        const lying = await sharp(await redBlue(600, 600))
            .jpeg()
            .withMetadata({ orientation: 6 })
            .toBuffer();
        const jpeg = readStoredImage(await saveGroupImage(7, lying));
        const [topRed, , topBlue] = await pixel(jpeg, 256, 60);
        const [bottomRed, , bottomBlue] = await pixel(jpeg, 256, 450);
        expect(topRed).toBeGreaterThan(200);
        expect(topBlue).toBeLessThan(60);
        expect(bottomBlue).toBeGreaterThan(200);
        expect(bottomRed).toBeLessThan(60);
    });

    it('puts a transparent picture on white', async () => {
        const transparent = await sharp({
            create: {
                width: 300,
                height: 300,
                channels: 4,
                background: { r: 0, g: 0, b: 0, alpha: 0 },
            },
        })
            .png()
            .toBuffer();
        const jpeg = readStoredImage(await saveGroupImage(7, transparent));
        for (const value of await pixel(jpeg, 256, 256)) expect(value).toBeGreaterThan(245);
    });

    it('rejects a file that is no picture, in German', async () => {
        await expect(saveGroupImage(7, Buffer.from('kein Bild'))).rejects.toMatchObject({
            status: 400,
            message: 'Das Bild konnte nicht gelesen werden. Bitte ein JPEG- oder PNG-Foto wählen.',
        });
        expect(fs.existsSync(path.join(dataDir, 'images'))).toBe(false);
    });

    it('gives every upload a new handle, so the address of the picture changes', async () => {
        const picture = await redBlue(200, 200);
        const first = await saveGroupImage(7, picture);
        const second = await saveGroupImage(7, picture);
        expect(groupImageVersion(first)).toMatch(/^[0-9a-f-]{36}$/);
        expect(groupImageVersion(first)).not.toBe(groupImageVersion(second));
        expect(groupImageVersion(null)).toBeNull();
    });

    it('removes a picture that was replaced, and nothing outside the data folder', async () => {
        const stored = await saveGroupImage(7, await redBlue(200, 200));
        removeStoredImage(stored);
        expect(() => readStoredImage(stored)).toThrow('Dieses Bild gibt es nicht.');
        // Removing it again is fine.
        removeStoredImage(stored);

        const outside = path.join(os.tmpdir(), `splitti-outside-${process.pid}.txt`);
        fs.writeFileSync(outside, 'bleibt');
        try {
            removeStoredImage(path.relative(dataDir, outside));
            expect(fs.readFileSync(outside, 'utf8')).toBe('bleibt');
        } finally {
            fs.rmSync(outside, { force: true });
        }
    });
});
