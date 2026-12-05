//! Step 2 of the text recognition: find the pieces of text on the paper.
//!
//! A crumpled receipt is not flat: lines bend, and the price column can sit a
//! little higher or lower than the names. Page layout analysis that expects
//! straight, parallel lines breaks on that. So this module works out the layout
//! bottom-up and locally. Connected blobs of print are letters. Letters next to
//! each other form a fragment ("KLC.Nougat Pockets", "2,79 B"). Each fragment
//! gets its own tilt. Pure logic on the ink mask, testable without Tesseract.

use std::collections::HashMap;

/// A connected blob of print. `right` and `bottom` are exclusive.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Component {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
    pub area: i32,
}

impl Component {
    fn height(&self) -> f64 {
        f64::from(self.bottom - self.top)
    }

    fn width(&self) -> f64 {
        f64::from(self.right - self.left)
    }

    fn center_x(&self) -> f64 {
        f64::from(self.left + self.right) / 2.0
    }

    fn center_y(&self) -> f64 {
        f64::from(self.top + self.bottom) / 2.0
    }
}

/// A run of letters on one line.
#[derive(Debug, Clone, PartialEq)]
pub struct Fragment {
    /// Bounding box of its letters and attached marks. `right` and `bottom` are exclusive.
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
    /// Center of the band of letters.
    pub cx: f64,
    pub cy: f64,
    /// Tilt of the text line as dy/dx (positive: falls to the right).
    pub slope: f64,
    /// Median height of its letters.
    pub letter_height: f64,
    /// From left to right.
    pub letters: Vec<Component>,
    /// Small print around the letters that belongs to no other fragment: commas, dots, signs.
    pub marks: Vec<Component>,
}

/// The text fragments of a receipt.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Segmentation {
    /// From top to bottom.
    pub fragments: Vec<Fragment>,
    /// Median letter height of the whole receipt in pixels. 0 if no text was found.
    pub letter_height: f64,
    /// Prevailing tilt of the text lines as dy/dx.
    pub slope: f64,
}

const MIN_AREA: i32 = 6;

/// Labels the 8-connected blobs of the ink mask (1 = print), in reading order of their first pixel.
///
/// # Panics
///
/// Panics if `ink` is not `width * height` long.
pub fn find_components(ink: &[u8], width: usize, height: usize) -> Vec<Component> {
    assert_eq!(ink.len(), width * height, "the ink mask must cover the whole image");
    let mut seen = vec![false; ink.len()];
    let mut stack: Vec<usize> = Vec::new();
    let mut components = Vec::new();

    for start in 0..ink.len() {
        if ink[start] != 1 || seen[start] {
            continue;
        }
        let (mut left, mut right, mut top, mut bottom) = (width, 0, height, 0);
        let mut area = 0;
        stack.push(start);
        seen[start] = true;
        while let Some(pixel) = stack.pop() {
            let x = pixel % width;
            let y = pixel / width;
            area += 1;
            left = left.min(x);
            right = right.max(x + 1);
            top = top.min(y);
            bottom = bottom.max(y + 1);
            for ny in y.saturating_sub(1)..(y + 2).min(height) {
                for nx in x.saturating_sub(1)..(x + 2).min(width) {
                    let next = ny * width + nx;
                    if ink[next] == 1 && !seen[next] {
                        seen[next] = true;
                        stack.push(next);
                    }
                }
            }
        }
        if area >= MIN_AREA {
            components.push(Component {
                left: left as i32,
                top: top as i32,
                right: right as i32,
                bottom: bottom as i32,
                area,
            });
        }
    }
    components
}

/// A fragment in the making. Letters are kept as indices into the list of
/// components as well, because two blobs can have the same box.
#[derive(Clone)]
struct Draft {
    fragment: Fragment,
    letter_ids: Vec<usize>,
    /// True if the fragment is long enough to tell its own tilt.
    own_slope: bool,
}

/// Groups blobs into text fragments.
pub fn group_fragments(components: &[Component]) -> Segmentation {
    // The typical letter: not tiny, not huge, reasonably filled.
    let candidates: Vec<f64> = components
        .iter()
        .filter(|c| {
            let (h, w) = (c.height(), c.width());
            (12.0..=90.0).contains(&h) && w <= 3.0 * h && f64::from(c.area) >= 0.15 * w * h
        })
        .map(Component::height)
        .collect();
    if candidates.len() < 10 {
        return Segmentation::default();
    }
    let typical_height = median(&candidates);

    // Letters and digits, including the double-height total. Wide blobs are letters
    // that touch each other. Anything larger is a crease, a shadow or a stain.
    let is_letter: Vec<bool> = components
        .iter()
        .map(|c| {
            let h = c.height();
            h >= 0.45 * typical_height && h <= 3.2 * typical_height && c.width() <= 8.0 * typical_height
        })
        .collect();
    let letters: Vec<usize> = (0..components.len()).filter(|&id| is_letter[id]).collect();
    // Marks that sit between letters: "*", "-", "+".
    let marks: Vec<&Component> = components
        .iter()
        .filter(|c| {
            let (h, w) = (c.height(), c.width());
            h < 0.45 * typical_height && h >= 2.0 && w >= 2.0 && w <= 1.2 * typical_height && c.area >= 8
        })
        .collect();

    let mut sets = DisjointSets::new(letters.len());

    // Letters chain to the next letter on the same line.
    let mut order: Vec<usize> = (0..letters.len()).collect();
    order.sort_by_key(|&index| components[letters[index]].left);
    for (i, &first) in order.iter().enumerate() {
        let a = &components[letters[first]];
        let ha = a.height();
        for &second in &order[i + 1..] {
            let b = &components[letters[second]];
            let hb = b.height();
            let gap = f64::from(b.left - a.right);
            if gap > 1.5 * 3.2 * typical_height {
                break;
            }
            if gap > 1.5 * ha.max(hb) {
                continue;
            }
            // Same line: they overlap vertically by at least half of the smaller one,
            // and they have a similar size. The double-height total is a line of its own.
            let overlap = f64::from(a.bottom.min(b.bottom) - a.top.max(b.top));
            if overlap < 0.5 * ha.min(hb) {
                continue;
            }
            if ha.max(hb) > 2.2 * ha.min(hb) {
                continue;
            }
            sets.union(first, second);
        }
    }

    // A mark joins the letters on both sides if it sits at their mid-height.
    // That connects "3", "*" and "1,00".
    for mark in marks {
        let my = mark.center_y();
        let mut left_neighbor = None;
        let mut right_neighbor = None;
        let mut left_gap = f64::INFINITY;
        let mut right_gap = f64::INFINITY;
        for (index, &id) in letters.iter().enumerate() {
            let letter = &components[id];
            let h = letter.height();
            if my < f64::from(letter.top) + 0.1 * h || my > f64::from(letter.bottom) - 0.1 * h {
                continue;
            }
            let gap_to_left = f64::from(mark.left - letter.right);
            let gap_to_right = f64::from(letter.left - mark.right);
            if gap_to_left >= -2.0 && gap_to_left <= h && gap_to_left < left_gap {
                left_gap = gap_to_left;
                left_neighbor = Some(index);
            }
            if gap_to_right >= -2.0 && gap_to_right <= h && gap_to_right < right_gap {
                right_gap = gap_to_right;
                right_neighbor = Some(index);
            }
        }
        if let (Some(left), Some(right)) = (left_neighbor, right_neighbor) {
            sets.union(left, right);
        }
    }

    // The groups, in the order in which their first letter appears.
    let mut groups: Vec<Vec<usize>> = Vec::new();
    let mut group_of_root: HashMap<usize, usize> = HashMap::new();
    for (index, &id) in letters.iter().enumerate() {
        let root = sets.find(index);
        let group = *group_of_root.entry(root).or_insert_with(|| {
            groups.push(Vec::new());
            groups.len() - 1
        });
        groups[group].push(id);
    }

    let mut drafts: Vec<Draft> = Vec::new();
    for mut group in groups {
        // A single blob is far more often a speck or a crease than text.
        if group.len() < 2 {
            continue;
        }
        // A blob much taller than its neighbors is a letter fused with the shadow
        // of a crease. It stays visible to the reader but does not define the line.
        let typical = median(&group.iter().map(|&id| components[id].height()).collect::<Vec<_>>());
        let mut i = group.len();
        while i > 0 && group.len() > 2 {
            i -= 1;
            if components[group[i]].height() > 1.7 * typical {
                group.remove(i);
            }
        }
        drafts.push(build_fragment(components, group));
    }

    // Everything small that is not a letter of some fragment: commas, dots,
    // umlaut dots, "*", a leading minus, pieces of faint letters, and lone
    // letters such as a tax code that stands a little apart.
    let is_loose = |id: usize, used: &[bool]| {
        let c = &components[id];
        !used[id]
            && c.height() <= 3.2 * typical_height
            && c.width() <= 8.0 * typical_height
            && (c.area >= 8 || is_letter[id])
    };

    // Gives every fragment its tilt and the marks that lie in its band.
    let finish = |list: &mut [Draft]| -> f64 {
        let slope = prevailing_slope(list, typical_height);
        let mut used = vec![false; components.len()];
        for draft in list.iter_mut() {
            if !draft.own_slope {
                draft.fragment.slope = slope;
            }
            for &id in &draft.letter_ids {
                used[id] = true;
            }
        }
        let loose: Vec<&Component> = (0..components.len())
            .filter(|&id| is_loose(id, &used))
            .map(|id| &components[id])
            .collect();
        for Draft { fragment, .. } in list.iter_mut() {
            let reach = 0.3 * fragment.letter_height;
            let side_reach = 1.5 * fragment.letter_height;
            let (band_top, band_bottom) = band_of(fragment);
            fragment.marks = loose
                .iter()
                .filter(|c| {
                    let x = c.center_x();
                    let y = c.center_y() - fragment.slope * (x - fragment.cx);
                    if x < f64::from(fragment.left) - side_reach || x > f64::from(fragment.right) + side_reach {
                        return false;
                    }
                    if y < band_top - reach || y > band_bottom + reach {
                        return false;
                    }
                    // Not taller than the band itself: a crease crossing the line is no mark.
                    c.height() <= 1.2 * (band_bottom - band_top)
                })
                .map(|c| **c)
                .collect();
            for mark in &fragment.marks {
                fragment.left = fragment.left.min(mark.left);
                fragment.right = fragment.right.max(mark.right);
            }
        }
        slope
    };

    // Where print is faint a word falls apart into two groups. Groups that
    // continue each other on the same line, closer than about two letters, form
    // one fragment. The fragment is read in one piece, and nothing is read twice.
    // The second round measures the gap including the marks, that is, the faint
    // letters that did not get into a group.
    let mut drafts = merge_neighbors(components, drafts, 1.2);
    let mut slope = finish(&mut drafts);
    let again = merge_neighbors(components, drafts.clone(), 1.5);
    if again.len() != drafts.len() {
        drafts = again;
        slope = finish(&mut drafts);
    }

    let mut fragments: Vec<Fragment> = drafts.into_iter().map(|draft| draft.fragment).collect();
    fragments.sort_by(|a, b| a.cy.total_cmp(&b.cy));
    Segmentation {
        fragments,
        letter_height: typical_height,
        slope,
    }
}

/// Top and bottom of the band of letters of a fragment, after levelling its line.
pub(crate) fn band_of(fragment: &Fragment) -> (f64, f64) {
    let mut band_top = f64::INFINITY;
    let mut band_bottom = f64::NEG_INFINITY;
    for letter in &fragment.letters {
        let shift = fragment.slope * (letter.center_x() - fragment.cx);
        band_top = band_top.min(f64::from(letter.top) - shift);
        band_bottom = band_bottom.max(f64::from(letter.bottom) - shift);
    }
    (band_top, band_bottom)
}

/// Joins fragments that continue each other on the same line with a gap of at
/// most `max_gap` letter heights.
fn merge_neighbors(components: &[Component], drafts: Vec<Draft>, max_gap: f64) -> Vec<Draft> {
    let mut list = drafts;
    list.sort_by_key(|draft| draft.fragment.left);
    loop {
        let mut pair = None;
        'search: for i in 0..list.len() {
            for j in i + 1..list.len() {
                let a = &list[i].fragment;
                let b = &list[j].fragment;
                let size = a.letter_height.max(b.letter_height);
                let gap = f64::from(b.left - a.right);
                // A negative gap is fine: both may have claimed the marks between them.
                if gap > max_gap * size {
                    continue;
                }
                if size > 1.5 * a.letter_height.min(b.letter_height) {
                    continue;
                }
                let (longer, shorter) = if a.letters.len() >= b.letters.len() {
                    (a, b)
                } else {
                    (b, a)
                };
                let expected = longer.cy + longer.slope * (shorter.cx - longer.cx);
                if (expected - shorter.cy).abs() > 0.35 * size {
                    continue;
                }
                pair = Some((i, j));
                break 'search;
            }
        }
        let Some((i, j)) = pair else {
            return list;
        };
        let second = list.remove(j);
        let mut letter_ids = std::mem::take(&mut list[i].letter_ids);
        letter_ids.extend(second.letter_ids);
        list[i] = build_fragment(components, letter_ids);
    }
}

/// Geometry of a fragment from its letters.
fn build_fragment(components: &[Component], mut letter_ids: Vec<usize>) -> Draft {
    letter_ids.sort_by_key(|&id| components[id].left);
    let group: Vec<Component> = letter_ids.iter().map(|&id| components[id]).collect();
    let left = group.iter().map(|c| c.left).min().unwrap_or(0);
    let right = group.iter().map(|c| c.right).max().unwrap_or(0);
    let top = group.iter().map(|c| c.top).min().unwrap_or(0);
    let bottom = group.iter().map(|c| c.bottom).max().unwrap_or(0);
    let letter_height = median(&group.iter().map(Component::height).collect::<Vec<_>>());
    let cx = f64::from(left + right) / 2.0;

    // Tilt from the letters' bottom edges. The median of all pairwise slopes
    // ignores descenders and commas.
    let span = f64::from(right - left);
    let own_slope = group.len() >= 5 && span >= 3.0 * letter_height;
    let mut slope = 0.0;
    if own_slope {
        let mut slopes = Vec::new();
        for (i, a) in group.iter().enumerate() {
            for b in &group[i + 1..] {
                let dx = b.center_x() - a.center_x();
                if dx >= letter_height {
                    slopes.push(f64::from(b.bottom - a.bottom) / dx);
                }
            }
        }
        if !slopes.is_empty() {
            slope = median(&slopes).clamp(-0.25, 0.25);
        }
    }

    // Center line of the letters at the fragment's center.
    let centers: Vec<f64> = group
        .iter()
        .map(|c| c.center_y() - slope * (c.center_x() - cx))
        .collect();
    Draft {
        fragment: Fragment {
            left,
            top,
            right,
            bottom,
            cx,
            cy: median(&centers),
            slope,
            letter_height,
            letters: group,
            marks: Vec::new(),
        },
        letter_ids,
        own_slope,
    }
}

/// The tilt most text agrees on. Votes come from long fragments (their own tilt).
/// They also come from pairs of fragments that are far apart horizontally and
/// nearly level (name and price of the same line). Pairs from neighboring lines vote for
/// wildly different tilts and stay a minority.
fn prevailing_slope(drafts: &[Draft], letter_height: f64) -> f64 {
    // (slope, weight)
    let mut votes: Vec<(f64, f64)> = Vec::new();
    for draft in drafts {
        if draft.own_slope {
            votes.push((draft.fragment.slope, 2.0));
        }
    }
    for (i, first) in drafts.iter().enumerate() {
        for second in &drafts[i + 1..] {
            let dx = second.fragment.cx - first.fragment.cx;
            let dy = second.fragment.cy - first.fragment.cy;
            if dx.abs() < 5.0 * letter_height || dy.abs() > 1.2 * letter_height {
                continue;
            }
            votes.push((dy / dx, 1.0));
        }
    }
    if votes.is_empty() {
        return 0.0;
    }

    // Histogram over ±0.25 in steps of 0.01. The peak including its two neighbors wins.
    let mut bins = [0.0_f64; 51];
    for &(slope, weight) in &votes {
        // Rounds halves up, like the other roundings of the recognition.
        let bin = (slope / 0.01 + 0.5).floor() + 25.0;
        if (0.0..51.0).contains(&bin) {
            bins[bin as usize] += weight;
        }
    }
    let mut best = 25;
    let mut best_weight = -1.0;
    for bin in 0..bins.len() {
        let before = if bin > 0 { bins[bin - 1] } else { 0.0 };
        let after = bins.get(bin + 1).copied().unwrap_or(0.0);
        let weight = before + bins[bin] + after;
        if weight > best_weight {
            best_weight = weight;
            best = bin;
        }
    }
    let center = (best as f64 - 25.0) * 0.01;
    let mut sum = 0.0;
    let mut total = 0.0;
    for &(slope, weight) in &votes {
        if (slope - center).abs() <= 0.015 {
            sum += slope * weight;
            total += weight;
        }
    }
    if total > 0.0 { sum / total } else { center }
}

/// Union-find over the letters.
struct DisjointSets {
    parent: Vec<usize>,
}

impl DisjointSets {
    fn new(count: usize) -> Self {
        Self {
            parent: (0..count).collect(),
        }
    }

    fn find(&mut self, mut index: usize) -> usize {
        let mut root = index;
        while self.parent[root] != root {
            root = self.parent[root];
        }
        while self.parent[index] != root {
            index = std::mem::replace(&mut self.parent[index], root);
        }
        root
    }

    fn union(&mut self, a: usize, b: usize) {
        let (a, b) = (self.find(a), self.find(b));
        self.parent[a] = b;
    }
}

fn median(values: &[f64]) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let mut sorted = values.to_vec();
    sorted.sort_by(f64::total_cmp);
    let middle = sorted.len() / 2;
    if sorted.len() % 2 == 1 {
        sorted[middle]
    } else {
        (sorted[middle - 1] + sorted[middle]) / 2.0
    }
}
