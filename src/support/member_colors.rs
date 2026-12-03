//! The colours a member can have: one fixed palette, the same the app offers in the group settings.

/// In the order of the picker, by hue. The names are for the history.
pub const MEMBER_COLORS: [(&str, &str); 12] = [
    ("#b91c1c", "Rot"),
    ("#b45309", "Orange"),
    ("#ca8a04", "Gelb"),
    ("#4d7c0f", "Olivgrün"),
    ("#047857", "Grün"),
    ("#0e7490", "Türkis"),
    ("#1d4ed8", "Blau"),
    ("#6d28d9", "Violett"),
    ("#a21caf", "Magenta"),
    ("#ec4899", "Rosa"),
    ("#78350f", "Braun"),
    ("#475569", "Grau"),
];

/// Order in which new members get a colour: neighbours in the list differ clearly.
const ASSIGNMENT_ORDER: [&str; 12] = [
    "#1d4ed8", "#b45309", "#047857", "#ec4899", "#6d28d9", "#0e7490", "#b91c1c", "#4d7c0f", "#a21caf", "#475569",
    "#ca8a04", "#78350f",
];

pub fn is_member_color(value: &str) -> bool {
    MEMBER_COLORS.iter().any(|(color, _)| *color == value)
}

/// The colour for a new member: the first one nobody in the group has yet.
/// In a group with more members than colours they repeat in turn.
pub fn next_member_color<S: AsRef<str>>(taken: &[S]) -> &'static str {
    ASSIGNMENT_ORDER
        .iter()
        .find(|color| !taken.iter().any(|other| other.as_ref() == **color))
        .copied()
        .unwrap_or(ASSIGNMENT_ORDER[taken.len() % ASSIGNMENT_ORDER.len()])
}

/// "Rot" for "#b91c1c".
pub fn member_color_name(value: &str) -> &'static str {
    MEMBER_COLORS
        .iter()
        .find(|(color, _)| *color == value)
        .map(|(_, name)| *name)
        .unwrap_or("Farbe")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_members_get_colours_nobody_has_yet() {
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
    fn every_assigned_colour_is_in_the_palette() {
        assert!(ASSIGNMENT_ORDER.iter().all(|color| is_member_color(color)));
        assert_eq!(member_color_name("#ec4899"), "Rosa");
        assert_eq!(member_color_name("#000000"), "Farbe");
    }
}
