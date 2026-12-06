-- Move words and delete their notebook in the same SQLite statement/transaction.
CREATE TRIGGER vocabulary_book_preserve_words
BEFORE DELETE ON vocabulary_books
BEGIN
  SELECT RAISE(ABORT, 'Cannot delete default vocabulary book') WHERE OLD.id = 'default';
  UPDATE vocabulary SET book_id = 'default' WHERE book_id = OLD.id;
END;
