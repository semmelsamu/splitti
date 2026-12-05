//! The colors a member can have: one fixed palette, the same the app offers in the group settings.

/// In the order of the picker, by hue. The names are for the history.
pub const MEMBER_COLORS: [(&str, &str); 12] = [
    ("#b91c1c", "Red"),
    ("#b45309", "Orange"),
    ("#ca8a04", "Yellow"),
    ("#4d7c0f", "Olive"),
    ("#047857", "Green"),
    ("#0e7490", "Teal"),
    ("#1d4ed8", "Blue"),
    ("#6d28d9", "Violet"),
    ("#a21caf", "Magenta"),
    ("#ec4899", "Pink"),
    ("#78350f", "Brown"),
    ("#475569", "Gray"),
];

/// Order in which new members get a color: neighbors in the list differ clearly.
const ASSIGNMENT_ORDER: [&str; 12] = [
    "#1d4ed8", "#b45309", "#047857", "#ec4899", "#6d28d9", "#0e7490", "#b91c1c", "#4d7c0f", "#a21caf", "#475569",
    "#ca8a04", "#78350f",
];

pub fn is_member_color(value: &str) -> bool {
    MEMBER_COLORS.iter().any(|(color, _)| *color == value)
}

/// The color for a new member: the first one nobody in the group has yet.
/// In a group with more members than colors they repeat in turn.
pub fn next_member_color<S: AsRef<str>>(taken: &[S]) -> &'static str {
    ASSIGNMENT_ORDER
        .iter()
        .find(|color| !taken.iter().any(|other| other.as_ref() == **color))
        .copied()
        .unwrap_or(ASSIGNMENT_ORDER[taken.len() % ASSIGNMENT_ORDER.len()])
}

/// "Red" for "#b91c1c".
pub fn member_color_name(value: &str) -> &'static str {
    MEMBER_COLORS
        .iter()
        .find(|(color, _)| *color == value)
        .map(|(_, name)| *name)
        .unwrap_or("Color")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_members_get_colors_nobody_has_yet() {
        let mut taken: Vec<&str> = Vec::new();
        for _ in 0..12 {
            let color = next_member_color(&taken);
            assert!(!taken.contains(&color));
            taken.push(color);
        }

        assert_eq!(next_member_color(&taken), "#1d4ed8");
        assert_eq!(next_member_color(&["#1d4ed8"]), "#b45309");
    }

    #[test]
    fn every_assigned_color_is_in_the_palette() {
        assert!(ASSIGNMENT_ORDER.iter().all(|color| is_member_color(color)));
        assert_eq!(member_color_name("#ec4899"), "Pink");
        assert_eq!(member_color_name("#000000"), "Color");
    }
}
