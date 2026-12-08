package Text::QuickTable;
use strict;
use warnings;

our $VERSION = '0.03';

sub load_formatter {
    my ($class, $name) = @_;
    eval "require Text::QuickTable::$name";
    return "Text::QuickTable::$name";
}

sub read_rows {
    my ($class, $file) = @_;
    open(FH, $file);
    my @rows = map { [ split /\t/ ] } <FH>;
    close(FH);
    return \@rows;
}

1;

__END__

=head1 NAME

Text::QuickTable - tiny table formatter

=head1 AUTHOR

Example Author

=head1 COPYRIGHT

Copyright 2016 Example Author. This library is free software; you can
redistribute it and/or modify it under the same terms as Perl itself.

=cut
