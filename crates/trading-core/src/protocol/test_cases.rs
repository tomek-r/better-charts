//! Table helpers driving one-field-at-a-time protocol validation cases.

pub(super) type Change<T> = fn(&mut T);

pub(super) fn assert_each_change_is_rejected<T: Clone>(
    valid: &T,
    cases: &[(&str, Change<T>)],
    validate: impl Fn(&T) -> Result<(), &'static str>,
    error: &'static str,
) {
    assert_eq!(validate(valid), Ok(()), "unchanged fixture must be valid");
    for &(label, change) in cases {
        let mut changed = valid.clone();
        change(&mut changed);
        assert_eq!(validate(&changed), Err(error), "case {label}");
    }
}

pub(super) fn assert_each_change_is_accepted<T: Clone>(
    valid: &T,
    cases: &[(&str, Change<T>)],
    validate: impl Fn(&T) -> Result<(), &'static str>,
) {
    assert_eq!(validate(valid), Ok(()), "unchanged fixture must be valid");
    for &(label, change) in cases {
        let mut changed = valid.clone();
        change(&mut changed);
        assert_eq!(validate(&changed), Ok(()), "case {label}");
    }
}
